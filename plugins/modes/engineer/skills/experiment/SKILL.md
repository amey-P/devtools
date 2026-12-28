---
name: experiment
description: Use when a prototype or controlled measurement can settle a consequential technical choice. Compare against the current approach and recommend from observed results.
---

# Decide with a small experiment

1. State the decision, the correctness condition and what observation would change your recommendation. No meaningful fork means no experiment.
2. Use the current approach as the control. Run the smallest representative example against each option, keeping inputs, environment and observation points equal. Prefer one reusable scenario with interchangeable runners. Isolate scratch state from user data. Do not install speculative dependencies into the project.
3. Include the difficult case: change a file after indexing, interrupt an operation, replay a late response or try the narrow viewport. Check outputs and failures, not just exit codes. Confirm the intended work actually ran.
4. For speed claims separate cold startup from repeat use. Alternate repeated trials and compare the spread to the difference. Measure the whole path a user waits for. Use counters or a separate profiling run to identify the bottleneck. Treat a noisy or unfair comparison as inconclusive.
5. Recommend the simplest adequate option with the decisive observation, downside and remaining uncertainty. Prototypes are disposable. Keep a reusable check when others will need to reproduce the result. Show alternatives and let the user choose when the distinction is preference rather than correctness.

Use codemode to compose tools and return only the relevant observations. Check rejected calls, MCP isError/content and subprocess exit codes before comparing. A sandboxed script does not undo a tool's effects. Clean up only what the run owns.
