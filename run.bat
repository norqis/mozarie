@echo off
chcp 65001 >nul
setlocal
if /i "%~1"=="--browser" set "MOZARIE_BROWSER=1"
set "APP_DIR=%~dp0"
if not exist "%APP_DIR%Mozarie.exe" if exist "%APP_DIR%mozarie\Mozarie.exe" copy /b "%APP_DIR%mozarie\Mozarie.exe" "%APP_DIR%Mozarie.exe" >nul
if defined MOZARIE_PYTHON set "PYTHON=%MOZARIE_PYTHON%"
if defined MOZARIE_PYTHON goto :python_selected
set "PYTHON=%APP_DIR%.venv\Scripts\python.exe"

:python_selected
if not exist "%PYTHON%" if defined MOZARIE_PYTHON goto :invalid_mozarie_python
if not exist "%PYTHON%" goto :setup_required
call :validate_python
if errorlevel 1 if defined MOZARIE_PYTHON goto :invalid_mozarie_python
if errorlevel 1 goto :setup_required
if defined MOZARIE_PYTHON if not defined MOZARIE_RUNTIME goto :runtime_required
if defined MOZARIE_PYTHON goto :runtime_preflight
if not exist "%APP_DIR%.venv\.mozarie-ready" goto :setup_required
if not defined MOZARIE_RUNTIME (
  pushd "%APP_DIR%"
  for /f "delims=" %%R in ('call "%PYTHON%" -m mozarie.runtime_profile show --venv "%APP_DIR%.venv"') do set "MOZARIE_RUNTIME=%%R"
  popd
  if not defined MOZARIE_RUNTIME goto :setup_required
)
:runtime_preflight
pushd "%APP_DIR%"
"%PYTHON%" -m mozarie.runtime_profile preflight "%MOZARIE_RUNTIME%" --venv "%APP_DIR%.venv" --require-installed
set "RUNTIME_CHECK=%ERRORLEVEL%"
popd
if not "%RUNTIME_CHECK%"=="0" goto :runtime_invalid
:start
echo [Mozarie] Preparing Mozarie... / Mozarieを準備しています...
"%PYTHON%" "%APP_DIR%server.py"
set "EXIT_CODE=%ERRORLEVEL%"
if "%EXIT_CODE%"=="0" exit /b 0
echo Mozarie stopped with exit code %EXIT_CODE%.
pause
exit /b %EXIT_CODE%

:validate_python
"%PYTHON%" -c "import struct, sys; raise SystemExit(0 if (3, 11) <= sys.version_info < (3, 15) and struct.calcsize('P') == 8 else 1)" >nul 2>nul
exit /b %ERRORLEVEL%

:setup_required
echo [Mozarie] Initial setup is required. Run setup.bat once, then start with run.bat. / 初回セットアップが必要です。setup.batを一度実行してから、run.batを起動してください。
pause
exit /b 1

:runtime_invalid
echo [Mozarie] The selected ONNX Runtime is inconsistent. Mozarie did not start. Run setup.bat again to repair it. / 選択したONNX Runtimeの状態が一致しないため、Mozarieは起動しませんでした。setup.batを再実行して修復してください。
pause
exit /b 1

:runtime_required
echo [Mozarie] MOZARIE_RUNTIME is required with MOZARIE_PYTHON. Set it to cuda, directml, or cpu. / MOZARIE_PYTHONを使う場合は、MOZARIE_RUNTIMEへcuda、directml、cpuのいずれかを指定してください。
pause
exit /b 1

:invalid_mozarie_python
echo [Mozarie] MOZARIE_PYTHON is invalid. Set it to a 64-bit Python 3.11 to 3.14 executable. / MOZARIE_PYTHON が正しくありません。64-bit Python 3.11〜3.14 の実行ファイルを設定してください。
pause
exit /b 1
