@echo off
rem SignBridge: downloads the Basic ASL training data (about 9.6 GB) into a "datasets" folder next to
rem the SignBridge folder. Needs internet, Python 3.11 or newer, Node.js and a free Kaggle account.
rem Safe to stop (close the window) and run again: finished files are skipped.
rem Do not run it on two computers at the same time with the same Kaggle account: Kaggle limits
rem downloads per account, so both would crawl.
rem
rem   GET-DATASETS.bat             everything
rem   GET-DATASETS.bat pick-only   sign-in, index files and file lists only (no big downloads)
setlocal
cd /d "%~dp0"
for %%I in ("%~dp0..\datasets") do set "DATA=%%~fI"

python -c "import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)" >nul 2>nul || (echo Python 3.11 or newer is needed. Get it from https://www.python.org - tick "Add python.exe to PATH" - and run this again. & pause & exit /b 1)
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=12)||(a===20&&b>=19)?0:1)" || (echo Your Node.js is too old: SignBridge needs version 22.12 or newer. Get the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist node_modules (
  echo Installing SignBridge ^(first run only^)...
  call npm install || (echo npm install failed. & pause & exit /b 1)
)

echo.
echo [1/5] Kaggle tool
python -m pip show kaggle >nul 2>nul || python -m pip install --user kaggle six || (echo Could not install the Kaggle tool. & pause & exit /b 1)
python -m pip show six >nul 2>nul || python -m pip install --user six || (echo Could not install six. & pause & exit /b 1)

echo.
echo [2/5] Kaggle sign-in
python -P -c "from kaggle.api.kaggle_api_extended import KaggleApi; KaggleApi().authenticate()" >nul 2>nul
if errorlevel 1 (
  echo A browser window opens: sign in to Kaggle there and click Authorize.
  python -m kaggle auth login || (echo Kaggle sign-in failed. & pause & exit /b 1)
) else (
  echo Already signed in.
)

echo.
echo [3/5] Index files ^(small^)
python -P scripts\kaggle_download.py --dataset sohier/461054610546105 --dest "%DATA%\asl-signs-rerun" --file labels.parqet --file sign_to_prediction_index_map.json --workers 2 || goto :failed
python -P scripts\kaggle_download.py --dataset risangbaskoro/wlasl-processed --dest "%DATA%\wlasl" --file WLASL_v0.3.json --file missing.txt --file wlasl_class_list.txt --workers 2 || goto :failed

echo.
echo [4/5] Choosing the files ^(scripts\data\dataset-plan.json^)
call npm run datasets:pick -- --root "%DATA%" || goto :failed
if /i "%~1"=="pick-only" goto :done

echo.
echo [5/5] Downloading: several hours. The Mendeley alphabet zip downloads in its own window.
start "SignBridge: Mendeley alphabet download" cmd /c python -P scripts\download_large_file.py "https://data.mendeley.com/public-files/datasets/97yd3b5f5h/files/3c02e92d-6897-46b9-b724-75dceba55f62/file_downloaded" "%DATA%\mendeley-asl-alphabet\asl-fingerspelling-images.zip" --size 3488894106 ^& pause
python -P scripts\kaggle_download.py --dataset risangbaskoro/wlasl-processed --dest "%DATA%\wlasl" --list "%DATA%\wlasl\_wanted.txt" --workers 4 || goto :failed
python -P scripts\kaggle_download.py --dataset sohier/461054610546105 --dest "%DATA%\asl-signs-rerun" --list "%DATA%\asl-signs-rerun\_wanted.txt" --workers 4 || goto :failed

:done
echo.
echo Finished. Data folder: %DATA%
pause
exit /b 0

:failed
echo.
echo Something failed ^(see above^). Run GET-DATASETS.bat again to continue where it stopped.
pause
exit /b 1
