import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkCompose,
  checkScriptAgreesWithCompose,
  envKeys,
  settingsFields,
  environReads,
  processEnvReads,
  checkEnvTemplates,
  findNeonHosts,
} from "./infra-config.mjs";

// The relevant part of `docker compose config --format json` for db-test.
function compose(over = {}) {
  return {
    services: {
      "db-test": {
        image: "postgres:18-alpine",
        profiles: ["test"],
        environment: { POSTGRES_DB: "l7_test", POSTGRES_USER: "postgres", POSTGRES_PASSWORD: "postgres" },
        ports: [{ mode: "ingress", target: 5432, published: "5434", protocol: "tcp" }],
        tmpfs: ["/var/lib/postgresql"],
        ...over,
      },
    },
  };
}

// --- compose pins ---------------------------------------------------------------

test("the real db-test settings pass", () => {
  assert.deepEqual(checkCompose(compose()), []);
});

test("each compose pin fails on its own", () => {
  const cases = {
    image: [{ image: "postgres:16-alpine" }, /PostgreSQL 18/],
    port: [{ ports: [{ target: 5432, published: "5435" }] }, /5434/],
    target: [{ ports: [{ target: 5433, published: "5434" }] }, /5432/],
    tmpfs: [{ tmpfs: undefined }, /tmpfs/],
    volume: [{ volumes: [{ type: "volume", source: "pgdata", target: "/var/lib/postgresql/data" }] }, /volume/],
    profile: [{ profiles: undefined }, /profile/],
    db: [{ environment: { POSTGRES_DB: "l7_dev" } }, /l7_test/],
  };
  for (const [name, [over, message]] of Object.entries(cases)) {
    const problems = checkCompose(compose(over));
    assert.equal(problems.length, 1, `${name}: ${JSON.stringify(problems)}`);
    assert.match(problems[0], message, name);
  }
});

test("a missing db-test service fails", () => {
  assert.match(checkCompose({ services: {} })[0], /db-test/);
});

test("the script's port and project must match", () => {
  const ok = 'DB_PORT=5434\nCOMPOSE=(docker compose -f "$ROOT/docker-compose.yml" -p l7-test --profile test)\n';
  assert.deepEqual(checkScriptAgreesWithCompose(ok), []);
  assert.match(checkScriptAgreesWithCompose(ok.replace("5434", "5435"))[0], /DB_PORT/);
  assert.match(checkScriptAgreesWithCompose(ok.replace("l7-test", "other"))[0], /l7-test/);
});

// --- env templates --------------------------------------------------------------

test("parsing: template keys, Settings fields, os.environ reads, process.env reads", () => {
  assert.deepEqual(envKeys("# comment\nA=1\n\nB_C=\nexport D=x\n"), ["A", "B_C", "D"]);
  const config = `class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env")

    DATABASE_URL: str
    JWT_EXPIRE_DAYS: int = 14


settings = Settings()
`;
  assert.deepEqual(settingsFields(config), ["DATABASE_URL", "JWT_EXPIRE_DAYS"]);
  assert.deepEqual(environReads('x = os.environ["DATABASE_URL"]\ny = os.environ.get("OTHER", "d")\n'), ["DATABASE_URL", "OTHER"]);
  assert.deepEqual(processEnvReads("const a = process.env.BACKEND_URL;\nif (process.env.NODE_ENV) {}\n"), ["BACKEND_URL", "NODE_ENV"]);
});

const sources = (over = {}) => ({
  backendTemplate: "DATABASE_URL=x\nJWT_SECRET=x\n",
  configPy: "class Settings(BaseSettings):\n    JWT_SECRET: str\n",
  alembicEnv: 'url = os.environ["DATABASE_URL"]\n',
  frontendTemplate: "BACKEND_URL=http://localhost:8000\n",
  frontendReads: ["BACKEND_URL", "NODE_ENV"],
  ...over,
});

test("matching templates pass; NODE_ENV is runtime-provided", () => {
  assert.deepEqual(checkEnvTemplates(sources()), []);
});

test("a Settings field missing from the backend template fails, and so does the reverse", () => {
  const missing = checkEnvTemplates(sources({ configPy: "class Settings(BaseSettings):\n    JWT_SECRET: str\n    NEW_KEY: str\n" }));
  assert.match(missing.join("\n"), /NEW_KEY.*missing from backend\/\.env\.example/);
  const extra = checkEnvTemplates(sources({ backendTemplate: "DATABASE_URL=x\nJWT_SECRET=x\nGOOGLE_REDIRECT_URI=x\n" }));
  assert.match(extra.join("\n"), /GOOGLE_REDIRECT_URI.*not read/);
});

test("a frontend process.env read missing from the template fails, and so does the reverse", () => {
  const missing = checkEnvTemplates(sources({ frontendReads: ["BACKEND_URL", "NEW_ONE"] }));
  assert.match(missing.join("\n"), /NEW_ONE.*missing from frontend\/\.env\.example/);
  const extra = checkEnvTemplates(sources({ frontendTemplate: "BACKEND_URL=x\nUNUSED=x\n" }));
  assert.match(extra.join("\n"), /UNUSED.*not read/);
});

// --- Neon hosts -----------------------------------------------------------------

test("finds a Neon endpoint host, not the bare word", () => {
  const host = ["ep-cool-sun-123456", "us-east-2", "aws", "neon", "tech"].join(".");
  assert.deepEqual(findNeonHosts(`DATABASE_URL=postgresql://u:p@${host}/db\n`), [{ line: 1, host }]);
  assert.deepEqual(findNeonHosts("Prod runs on Neon (neon.tech).\n"), []);
});
