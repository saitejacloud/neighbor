# evidence/e2e

Recorded runs of `npm run e2e:record` (the whole flow against the real 11 origins, over MCP) and
`npm run conformance:all -- --record` (the test-kit checks against every responder, both tallies
and the vendor). Each folder name is the UTC time of the run; `result.txt` states the CT time and
the git commit. `mcp-transcript.jsonl` is every request the asker-side driver made and what it got
back (server-to-server traffic is not in it). Data is synthetic. Nothing is edited after recording.
