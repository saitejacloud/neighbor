# Aborted discovery request in headless Chrome: root cause and proof

Recorded 2026-12-03 (CT) on the box. Real 11 origins, private network namespace, S5's browser driver.

**Cause.** A fresh Chrome profile installs the box's managed extensions about 0.5 s after start
(`crx_installer`: two preinstalled extensions, one with `<all_urls>`). When an install finishes, the browser
pushes updated URL-loader factories to the renderer (`TrackedChildURLLoaderFactoryBundle::NotifyUpdate`), and a
`fetch()` being issued at that instant is cancelled in the renderer (`net::ERR_ABORTED`, `canceled:true`, about
1 ms after `requestWillBeSent`). The request never reaches the network: no URL request or preflight in Chrome's
net-log, nothing at any server, `signal.aborted` false, no `abort()`, no navigation.

**Evidence.** Chrome traces (`loading,net,blink.*,devtools.timeline,toplevel`) of 5 failing runs: in all 5 the
cancelled request starts within about 0.3 to 5 ms of the last `crx_installer` event, and the renderer's
loader-factory-bundle update follows 0.25 ms later (e.g. run d23: `crx_installer RunInstallerCallbacks` at
-0.03 ms, `NotifyUpdateOnMainOrWorkerThread` at +0.25 ms, `DeletePendingRequest` of the request at +0.2 ms).
The profile's `Extensions/` folder held those two extensions.

**Ruled out.** Node keep-alive and the front proxy (the request never leaves Chrome; 3,150 plain fetches and 1,260
asker-client requests through the front, after the install had finished: 0 aborts); AbortController or timeout; page
navigation; CORS preflight cache (preflight never started); per-host socket pool; the DevTools Network domain
(still failed without it); the harness click method (failed with in-page clicks, more often); scroll and focus
(failed with both disabled); asker ledger/UI code (the same client and ledger in a page loop: 0 aborts).

**Fix.** The test Chrome starts with `--disable-extensions` (S1's Chrome harness already did). The harness now
fails if any read had to be re-sent.

**Proof (all real headless runs, 0 failed requests, 0 re-sent reads unless stated).**
| Run set | Runs | Reads re-sent / failures |
|---|---|---|
| extensions on (control), in-page clicks | 40 | 9 re-sent + 4 failed outright |
| extensions off, in-page clicks | 40 | 0 |
| extensions off, driver clicks | 40 | 0 |
| extensions off, final code, driver clicks | 30 | 0 |
