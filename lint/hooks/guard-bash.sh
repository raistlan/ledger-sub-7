#!/usr/bin/env bash
# PreToolUse guard for Bash. Plain bash, no subprocesses beyond `cat`: it runs
# before every shell command an agent makes, so it must stay well under 50 ms.
#
# deny: anything naming lint/baseline.json; skipping or disabling git hooks
#       (--no-verify, commit -n, core.hooksPath); the owner-only variables
#       L7_BASELINE_GROW and L7_SKIP_INFRA_TESTS.
# ask:  a command that names a protected check/hook/setting file AND looks like
#       it writes (redirect, sed -i, rm, mv, cp, git checkout/restore, a script).
#       Reads (cat, grep, git log) pass, and so does running a check
#       (node lint/run.mjs, scripts/infra-test.sh, node --test) next to an
#       unrelated edit.
#
# This blocks shortcuts, not a determined adversary: it matches text, it does not
# parse shell. Tests: lint/tests/hooks.test.mjs
input="$(cat)"

decide() {
  printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"%s","permissionDecisionReason":"%s"}}\n' "$1" "$2"
  exit 0
}

# The command as JSON-escaped text is good enough for matching.
[[ $input =~ \"command\"[[:space:]]*:[[:space:]]*\"(([^\"\\]|\\.)*)\" ]] || exit 0
cmd="${BASH_REMATCH[1]}"

# Commit messages are prose, not commands: drop them before matching, so a
# message may mention lint/baseline.json, --no-verify or "-n". Only messages
# that belong to `git commit` are dropped; a heredoc that feeds a script is
# code, and its body stays checked. The text is JSON-escaped: newlines are \n
# and double quotes are \".
strip_commit_messages() {
  local s="$cmd" out="" marker delim head tail seg
  local re_heredoc="<<-?[[:space:]]*(\\\\?[\"'])?([A-Za-z_][A-Za-z0-9_]*)(\\\\?[\"'])?"
  local re_commit='(^|[[:space:]])git[[:space:]](.*[[:space:]])?commit([[:space:]]|$)'
  while [[ $s =~ $re_heredoc ]]; do
    marker="${BASH_REMATCH[0]}"
    delim="${BASH_REMATCH[2]}"
    head="${s%%"$marker"*}"
    tail="${s#*"$marker"}"
    seg="${head##*[;&|]}"
    seg="${seg##*\\n}"
    if [[ $seg =~ $re_commit ]]; then
      # Drop the body, up to the line that is exactly the delimiter.
      if [[ $tail == *"\\n$delim\\n"* ]]; then
        tail="\\n${tail#*"\\n$delim\\n"}"
      else
        tail=""
      fi
      out+="$head"
    else
      out+="$head$marker"
    fi
    s="$tail"
  done
  s="$out$s"

  # -m / --message values (flag clusters such as -anm keep their flags).
  if [[ $s =~ $re_commit ]]; then
    local re_dq='((-[a-zA-Z]*m|--message)(=|[[:space:]]+))\\"([^\\]|\\[^"])*\\"'
    local re_sq="((-[a-zA-Z]*m|--message)(=|[[:space:]]+))'[^']*'"
    while [[ $s =~ $re_dq ]]; do s="${s/"${BASH_REMATCH[0]}"/${BASH_REMATCH[1]}MSG}"; done
    while [[ $s =~ $re_sq ]]; do s="${s/"${BASH_REMATCH[0]}"/${BASH_REMATCH[1]}MSG}"; done
  fi
  cmd="$s"
}
strip_commit_messages

OWNER="This is owner-only. Fix the code instead; if you are blocked, stop and ask the user."

[[ $cmd =~ lint/baseline\.json ]] &&
  decide deny "lint/baseline.json can only be changed by the pre-commit hook (lowering) or the owner (growing). $OWNER"
[[ $cmd =~ --no-verify ]] &&
  decide deny "Skipping git hooks (--no-verify) is not allowed. $OWNER"
[[ $cmd =~ (^|[^[:alnum:]_-])git[[:space:]]([^|\;\&]*[[:space:]])?commit[[:space:]]([^|\;\&]*[[:space:]])?-[a-zA-Z]*n[a-zA-Z]*([[:space:]]|$) ]] &&
  decide deny "git commit -n skips the git hooks. $OWNER"
# Setting or unsetting core.hooksPath disables the hooks; reading it is fine.
#   git -c core.hooksPath=... | git config [opts] core.hooksPath <value> | --unset core.hooksPath
[[ $cmd =~ core\.hooksPath= ||
   $cmd =~ --unset(-all)?[[:space:]]+core\.hooksPath ||
   $cmd =~ config[[:space:]]([^|\;\&]*[[:space:]])?core\.hooksPath[[:space:]]+[^-|\;\&[:space:]] ]] &&
  decide deny "Changing core.hooksPath would disable the git hooks. $OWNER"
[[ $cmd =~ L7_BASELINE_GROW|L7_SKIP_INFRA_TESTS ]] &&
  decide deny "L7_BASELINE_GROW and L7_SKIP_INFRA_TESTS are for the owner only. $OWNER"

PROTECTED='(lint/(rules|rule-tests|lib|hooks|tests)/|lint/run\.mjs|sgconfig\.yml|\.githooks/|\.claude/settings[^[:space:]]*\.json|scripts/infra-test\.sh)'
# Running a check is not changing it: drop invocations of the check entry
# points, when they are the command word (optionally after VAR=value, `bash `
# or `./`), before looking for protected paths. The same path as an argument
# or a redirect target (cp x scripts/infra-test.sh, > lint/run.mjs) still counts.
scan="$cmd"
RUN_CHECK='(^|[;&|(]|\\n)[[:space:]]*([A-Za-z_][A-Za-z0-9_]*=[^[:space:];&|]*[[:space:]]+)*(bash[[:space:]]+|\./)?(node[[:space:]]+lint/run\.mjs|scripts/infra-test\.sh|node[[:space:]]+--test[[:space:]]+[^;&|]*)'
for ((i = 0; i < 20; i++)); do
  [[ $scan =~ $RUN_CHECK ]] || break
  # Quoted replacement: under bash 5.2 an unquoted & in it expands to the match.
  scan="${scan/"${BASH_REMATCH[0]}"/"${BASH_REMATCH[1]} RUNCHECK"}"
done

if [[ $scan =~ $PROTECTED ]]; then
  # Harmless redirects should not count as writes.
  stripped="${scan//2>&1/}"
  stripped="${stripped//>\/dev\/null/}"
  WRITES='(>|(^|[^[:alnum:]_])(tee|rm|mv|cp|chmod|truncate|dd|install|ln|perl|python3?|ruby)([[:space:]]|$)|sed[[:space:]]+([^|]*[[:space:]])?-i|node[[:space:]]+-e|git[[:space:]]+(checkout|restore|rm|mv|apply|stash|reset))'
  [[ $stripped =~ $WRITES ]] &&
    decide ask "This command looks like it changes a protected lint/hook/settings file. Loosening a check needs the owner's approval."
fi
exit 0
