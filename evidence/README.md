# Recorded evidence

Each folder holds runs recorded by the repo's own scripts (`npm run e2e:record`,
`npm run e2e:browser`, `npm run conformance:record`, `npm run e2e:workers:record`, ...). Folder
names carry the UTC time of the run; `result.txt` / `run.txt` name the commit.

**Note, 4 Dec 2026:** the protocol identifiers were renamed on that day (contract v0.2.0,
`kit/contract/CONTRACT.md`). Evidence recorded before then is kept unchanged as a historical
record and uses the old ids: `/.well-known/common-cause.json`, the `common-cause-*/0.1` schema
ids, the `cc_*` MCP tools, the `CC_*` environment variables, `cc-share-json/0` and the
`*.cc.localhost` origins. Their current names are `/.well-known/neighbor.json`,
`neighbor-*/0.1`, `neighbor_*`, `NEIGHBOR_*`, `neighbor-share-json/0` and
`*.neighbor.localhost`. Nothing else about the protocol changed.
