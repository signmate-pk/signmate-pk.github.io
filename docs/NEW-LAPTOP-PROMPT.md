# Prompt for the new laptop

How to use it:

1. Copy `SignBridge-handoff-2026-12-03.zip` to the new laptop and extract it, for example to `D:\SignMate`.
2. Open Claude Code in that folder (or give Claude the ZIP).
3. Paste everything inside the box below as your first message.

```text
I am moving my SignBridge project to this new laptop and want to continue exactly where my last Claude session stopped (2026-12-03, Steps A and B done, downloads were still running). I am giving you SignBridge-handoff-2026-12-03.zip: the whole project folder without node_modules, dist and generated files.

Please do these steps in order, and report back before changing anything:

1. Unpack and locate. If the ZIP is not extracted yet, extract it to a short path such as D:\SignMate (ask me if unsure). The training data must later sit in a folder called "datasets" NEXT TO the project folder (for example D:\datasets). Work inside the project folder from now on.

2. Read the handoff first. Read HANDOFF.md completely, then docs/ORIGINAL-PLAN.md (my original plan, word for word) and docs/ANOTHER-LAPTOP.md. HANDOFF.md is the source of truth: what is done, the decisions I made, data sources and licences, measured numbers, known problems and the exact next steps. My rules in its section 1 still apply in full. Save my rules and the key facts to your memory for this project.

3. Inspect the project structure. Look at README.md, package.json, START.bat, GET-DATASETS.bat, src/ (especially src/recognition, src/features, src/datasets, src/data/vocabulary.json, src/avatar), scripts/ (especially scripts/data/dataset-plan.json, pick-dataset-files.mjs, kaggle_download.py, download_large_file.py, import-asl-signs.mjs) and docs/. Confirm that what you find matches HANDOFF.md, and tell me about anything that does not match.

4. Check setup and dependencies. Tell me what is missing, and ask me before installing any system software:
   - Node.js: "node --version" must be 22.12 or newer (20.19+ also works).
   - Python: "python --version" must be 3.11 or newer (only needed for the training data).
   - Google Chrome with the Claude in Chrome extension (I prefer it for web browsing; the built-in browser pane cannot use the webcam).
   - If node_modules is missing, run "npm install" (project packages only).
   - Then run "npm run typecheck" and "npm test". On the old laptop the type check was clean and 288 of 288 tests passed. Report the real result here.
   - Kaggle tool: check with "python -m pip show kaggle six". Do not sign in to Kaggle or download anything yet.

5. Check the training data. See whether a "datasets" folder exists next to the project. If it does, count the files with the progress command in docs/ANOTHER-LAPTOP.md and compare with the totals in HANDOFF.md section 3 (12,560 Rerun parquet files, 497 WLASL videos, alphabet zip of exactly 3,488,894,106 bytes). Do not download anything.

6. Summarise for me in simple English:
   - what is already done (Steps A to G, with real numbers),
   - the current state on this laptop (setup, tests, data),
   - what is missing or blocked,
   - the exact next steps from HANDOFF.md section 6,
   - the open questions from HANDOFF.md section 7 that I need to answer.

Then stop and wait for my answer. Ask me before large downloads, installing system software, or anything needing my Kaggle login. I will sign in to Kaggle myself. Never ask for or type my passwords or tokens, never commit credentials, and never upload my recordings or data anywhere. Use real measured numbers only, and say clearly when something failed or is uncertain.
```
