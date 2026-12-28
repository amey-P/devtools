---
name: verify
description: Use for regressions, UI, persistence, asynchronous or integration changes where a green check might hide a broken outcome. Prove the effect and test whether the check notices a defect.
---

# Would this catch the failure?

1. State the claim in observable terms. Use the project's verification instructions and existing fixtures first. Check the build and target you are driving. Identify any mocked boundary before deciding what a pass proves.
2. Reproduce a regression before fixing it when practical. If sensitivity is uncertain, break one behavior deliberately in a disposable copy. The intended assertion must fail for the expected reason. A load error proves nothing. A useful test should still pass if only private implementation changes.
3. Drive the relevant entry point. Verify both the action and an independent effect. For persistence, reopen cold without the original input: Fleet could reconstruct a missing saved message from the same terminal screen. For a send, inspect what the receiver actually got, not just the success banner.
4. For UI changes reuse one scenario for assertions and rendering where possible. Inspect the intermediate state that could be wrong. In Peruse, widening should preserve the position *within* a block, not just which block is visible. A handler test cannot prove native hit testing, focus or host delivery.
5. Run focused checks and the relevant project checks. Clean up your own processes and scratch data even on failure. Report the decisive before/after evidence, plus any unverified boundary. Do not turn an inconclusive result into a pass.

## Browser checks

Use existing browser tests where suitable. For interactive web checks use isolated Google Chrome via codemode: `return await api("chrome")`. Open a local page with new_page, take_snapshot and act through visible controls by uid. Reacquire handles after state changes. Wait for an observable result, compare console and network records with server-side effects, and show frames with `image(result.content.find(c => c.type === "image"))` after checking for errors. Close tabs you created. Do not use the person's browser profile, attach to an existing browser, or silently substitute a browser test for a native surface.
