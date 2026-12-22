# Reusing a result after a program changes

Status: proposed

On `e9aed405f7`, a script awaited `program("sample:marker", {})` and got A.
After the user trusted new contents at the same version, the next request
listed B. Repeating the call still returned A. A fresh call id returned B.
This also happened for a project program. Changing only an imported helper
reproduced it with identical entry bytes.

[`AgentTool`](../../../../packages/harness/src/agent/runtime/delegation/AgentTool.ts)
checks that the program is available, then looks up a completed child by
name, arguments and launch inputs. That key says nothing about the program
that ran. A child can also read a newer revision than the calling script
has pinned. The caller's listing cannot identify the child's code.

## Open decision

Should an identical call after a revision change require an explicit new
id? Repeating the work automatically could repeat a write. Prefer reporting
the earlier result as stale and asking for a fresh id when the revision
cannot be matched. Keep the existing completed-call index and subagent
reuse. Compare against what the child actually ran, including its available
modules, without building an import graph.

Check with an unchanged program, a changed helper and an untrusted edit.
The first should reuse the result. The second should never return A as B.
An untrusted edit must still fail the availability check before lookup.
