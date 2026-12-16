# Setting up SignBridge on another laptop

There are three separate things to move: **the app** (this folder), **your recorded signs** (they live
inside the browser, not in the folder), and **the training data** (the `datasets` folder, about 9.6 GB,
only needed to build the starter library and model).

## What the new laptop needs

| For | Install | Notes |
|---|---|---|
| The app | **Node.js 22.12 or newer** (LTS from <https://nodejs.org>) and **Google Chrome** | A webcam |
| The training data only | **Python 3.11 or newer** (<https://www.python.org>) | Tick **"Add python.exe to PATH"** in the installer |
| Downloading the data (instead of copying it) | A free **Kaggle account** | You sign in yourself, in your browser. The scripts never see a password |

About 10 GB of free disk space is needed for the data, on the same drive as the SignBridge folder.

## 1. Copy the app

Copy the SignBridge folder to the new laptop, for example with a USB stick. Leave out `node_modules`
and `dist`: they are rebuilt on the new laptop. Without them the folder is about 30 MB. With the stick
as drive `F:`:

```powershell
robocopy E:\SignMate F:\SignMate /E /XD node_modules dist
```

On the new laptop, copy `F:\SignMate` to the folder you want, for example `D:\SignMate`.

## 2. Start the app

Double-click **`START.bat`**. The first run needs internet once (it installs what the app needs).
Chrome then opens at <http://localhost:5180>; click **Allow** when it asks for the camera. After that
first run the app works offline.

## 3. Bring your recorded signs

Your words, samples and trained models are stored in Chrome on the old laptop, so copying the folder
does not move them.

1. Old laptop: **Training Studio → Export backup**. A `.signbridge` file is saved in Downloads.
2. Copy that file to the new laptop.
3. New laptop: **Training Studio → Import**, pick the file, then **Merge into my library**.

## 4. The training data

The scripts look for the data in a folder called `datasets` **next to** the SignBridge folder. For
example, if the app is at `D:\SignMate`, the data goes in `D:\datasets`.

**Option A: copy it (faster).** Copy `E:\datasets` from the old laptop to the new one, so it sits next to
the SignBridge folder. Wait until the downloads on the old laptop have finished first. If the copy is
incomplete, run option B afterwards: it only fetches what is missing.

**Option B: download it.** Double-click **`GET-DATASETS.bat`**. It:

1. checks for Python and Node.js, and installs the Kaggle tool if needed;
2. opens a browser window for you to sign in to Kaggle (first time only);
3. downloads the small index files and chooses the recordings (the word list is in
   `scripts/data/dataset-plan.json`);
4. downloads the alphabet pictures (3.3 GB) in a second window;
5. downloads the WLASL videos and then the asl-signs Rerun recordings in the main window.

This takes a long time, and Kaggle decides the speed. On the old laptop Kaggle allowed about 50 files a
minute for the WLASL videos, but then only about 10 a minute for the Rerun files. So the 12,560 Rerun
files can take anywhere from 5 to 20 hours. The alphabet zip arrived at about 0.5 MB/s (about 2 hours),
at the same time. You can close the windows and run `GET-DATASETS.bat` again later. Finished files are
skipped, and the alphabet zip continues where it stopped. The download lists go word by word, so if
you stop early, every word still has about the same number of recordings.

To test the setup without the big downloads, run `GET-DATASETS.bat pick-only`. It stops after step 3.

> **Only one download at a time.** Do not run `GET-DATASETS.bat` on two laptops at once with the same
> Kaggle account (Kaggle limits downloads per account, so both crawl). Also do not run two copies on the
> same laptop.

### Checking progress

Change the first line to your datasets folder, then paste the lines into PowerShell:

```powershell
$d = "D:\datasets"
$r = (Get-ChildItem "$d\asl-signs-rerun" -Recurse -Filter *.parquet).Count
$w = (Get-ChildItem "$d\wlasl\videos" -Filter *.mp4).Count
$m = 0; Get-ChildItem "$d\mendeley-asl-alphabet" -Recurse -File | ForEach-Object { $s = [IO.File]::Open($_.FullName, 'Open', 'Read', 'ReadWrite'); $m += $s.Length; $s.Close() }
"Rerun $r/12560 | WLASL $w/497 | alphabet {0:N0}/3327 MB" -f ($m / 1MB)
```

The finished totals are 12,560 Rerun files, 497 WLASL videos and 3,327 MB for the alphabet.

## The data licences

| Data | Licence | What it means for you |
|---|---|---|
| asl-signs Rerun Set (Kaggle `sohier/461054610546105`) | CC0 | Free to use. Samples built from it may ship inside the app |
| WLASL (Kaggle `risangbaskoro/wlasl-processed`) | C-UDA, non-commercial | Use it to train and test on your own computers only. Do not share it or ship it inside the app |
| ASL alphabet pictures (Mendeley Data, DOI 10.17632/97yd3b5f5h.1) | CC BY 4.0 | Free to use; give credit to the authors |

Nothing is uploaded anywhere. The scripts only download.
