import { createDateStore, publishBrowserDate } from "./localDate";

describe("createDateStore", () => {
  it("starts empty", () => {
    expect(createDateStore().get()).toBeNull();
  });

  it("returns what was set and notifies subscribers", () => {
    const store = createDateStore();
    const seen: (string | null)[] = [];
    store.subscribe(() => seen.push(store.get()));
    store.set("2030-01-02");
    expect(store.get()).toBe("2030-01-02");
    expect(seen).toEqual(["2030-01-02"]);
  });

  it("does not notify when the date is unchanged", () => {
    const store = createDateStore();
    store.set("2030-01-02");
    const listener = jest.fn();
    store.subscribe(listener);
    store.set("2030-01-02");
    expect(listener).not.toHaveBeenCalled();
  });

  it("stops notifying after unsubscribe", () => {
    const store = createDateStore();
    const listener = jest.fn();
    const unsubscribe = store.subscribe(listener);
    unsubscribe();
    store.set("2030-01-03");
    expect(listener).not.toHaveBeenCalled();
  });

  it("clear() empties it and notifies", () => {
    const store = createDateStore();
    store.set("2030-01-02");
    const listener = jest.fn();
    store.subscribe(listener);
    store.clear();
    expect(store.get()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("publishBrowserDate", () => {
  let visibility: DocumentVisibilityState;
  let clock: Date;
  let stop: () => void;
  const store = createDateStore();

  beforeEach(() => {
    visibility = "visible";
    clock = new Date(2030, 0, 1, 23, 59);
    jest.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  });
  afterEach(() => {
    stop();
    store.clear();
    document.cookie = "localDate=; max-age=0; path=/";
    jest.restoreAllMocks();
  });

  const start = () => (stop = publishBrowserDate({ store, now: () => clock.getTime() }));
  const changeVisibility = (to: DocumentVisibilityState) => {
    visibility = to;
    document.dispatchEvent(new Event("visibilitychange"));
  };

  it("sets the store and the cookie at once", () => {
    start();
    expect(store.get()).toBe("2030-01-01");
    expect(document.cookie).toContain("localDate=2030-01-01");
  });

  it("reads the clock again when the tab becomes visible, not when it hides", () => {
    start();
    clock = new Date(2030, 0, 2, 0, 1);
    changeVisibility("hidden");
    expect(store.get()).toBe("2030-01-01");
    changeVisibility("visible");
    expect(store.get()).toBe("2030-01-02");
    expect(document.cookie).toContain("localDate=2030-01-02");
  });

  it("stops when told to", () => {
    start();
    stop();
    clock = new Date(2030, 0, 2);
    changeVisibility("visible");
    expect(store.get()).toBe("2030-01-01");
  });
});
