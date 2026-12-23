@echo off
setlocal
title FGOCON
set "PYTHONUTF8=1"
set "PIP_DISABLE_PIP_VERSION_CHECK=1"

pushd "%~dp0" >nul 2>&1
if %errorlevel% neq 0 goto :err_dir

if not exist "padgrid_pc.py" goto :err_missing_files

echo ==================================================
echo   FGOCON Launcher
echo ==================================================
echo.

set "VPY=.venv\Scripts\python.exe"
set "DEPS_MARK=.venv\.deps_ok_v2"
set "CHK=%TEMP%\fgocon_pychk.txt"
set "PY_CMD="
set "PY_ARG="

if exist "%VPY%" goto :check_existing_venv
goto :find_python

:check_existing_venv
"%VPY%" -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>&1
if %errorlevel% equ 0 goto :check_deps
echo [FGOCON] Existing .venv is invalid or older than Python 3.10. Recreating...
rmdir /s /q ".venv" >nul 2>&1
goto :find_python

:find_python
echo [FGOCON] Searching for Python 3.10 or newer...

call :try_py_launcher "-3.12"
if defined PY_CMD goto :create_venv
call :try_py_launcher "-3.11"
if defined PY_CMD goto :create_venv
call :try_py_launcher "-3.13"
if defined PY_CMD goto :create_venv
call :try_py_launcher "-3.10"
if defined PY_CMD goto :create_venv
call :try_py_launcher "-3.14"
if defined PY_CMD goto :create_venv
call :try_py_launcher "-3"
if defined PY_CMD goto :create_venv

call :try_py_path "python"
if defined PY_CMD goto :create_venv
call :try_py_path "python3"
if defined PY_CMD goto :create_venv

call :try_py_exe "%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if defined PY_CMD goto :create_venv
call :try_py_exe "%LOCALAPPDATA%\Programs\Python\Python311\python.exe"
if defined PY_CMD goto :create_venv
call :try_py_exe "%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
if defined PY_CMD goto :create_venv
call :try_py_exe "%LOCALAPPDATA%\Programs\Python\Python310\python.exe"
if defined PY_CMD goto :create_venv
call :try_py_exe "%LOCALAPPDATA%\Programs\Python\Python314\python.exe"
if defined PY_CMD goto :create_venv
call :try_py_exe "%ProgramFiles%\Python312\python.exe"
if defined PY_CMD goto :create_venv
call :try_py_exe "%ProgramFiles%\Python311\python.exe"
if defined PY_CMD goto :create_venv
call :try_py_exe "%ProgramFiles%\Python313\python.exe"
if defined PY_CMD goto :create_venv
call :try_py_exe "%ProgramFiles%\Python314\python.exe"
if defined PY_CMD goto :create_venv
goto :err_no_python

:try_py_launcher
where py >nul 2>&1
if %errorlevel% neq 0 exit /b 1
del /f /q "%CHK%" >nul 2>&1
py %~1 -c "import sys; print('FGOCON_PY_OK' if sys.version_info >= (3, 10) else '')" >"%CHK%" 2>nul
if %errorlevel% neq 0 goto :try_fail
findstr /b /c:"FGOCON_PY_OK" "%CHK%" >nul 2>&1
if %errorlevel% neq 0 goto :try_fail
del /f /q "%CHK%" >nul 2>&1
set "PY_CMD=py"
set "PY_ARG=%~1"
exit /b 0

:try_py_path
where "%~1" >nul 2>&1
if %errorlevel% neq 0 exit /b 1
del /f /q "%CHK%" >nul 2>&1
"%~1" -c "import sys; print('FGOCON_PY_OK' if sys.version_info >= (3, 10) else '')" >"%CHK%" 2>nul
if %errorlevel% neq 0 goto :try_fail
findstr /b /c:"FGOCON_PY_OK" "%CHK%" >nul 2>&1
if %errorlevel% neq 0 goto :try_fail
del /f /q "%CHK%" >nul 2>&1
set "PY_CMD=%~1"
set "PY_ARG="
exit /b 0

:try_py_exe
if not exist "%~1" exit /b 1
del /f /q "%CHK%" >nul 2>&1
"%~1" -c "import sys; print('FGOCON_PY_OK' if sys.version_info >= (3, 10) else '')" >"%CHK%" 2>nul
if %errorlevel% neq 0 goto :try_fail
findstr /b /c:"FGOCON_PY_OK" "%CHK%" >nul 2>&1
if %errorlevel% neq 0 goto :try_fail
del /f /q "%CHK%" >nul 2>&1
set "PY_CMD=%~1"
set "PY_ARG="
exit /b 0

:try_fail
if defined CHK del /f /q "%CHK%" >nul 2>&1
exit /b 1

:create_venv
echo [FGOCON] Found Python:
"%PY_CMD%" %PY_ARG% --version
echo [FGOCON] Creating virtual environment (.venv)...
if exist ".venv" rmdir /s /q ".venv" >nul 2>&1
"%PY_CMD%" %PY_ARG% -m venv ".venv"
if %errorlevel% neq 0 goto :err_venv
if not exist "%VPY%" goto :err_venv

:check_deps
if exist "%DEPS_MARK%" goto :launch
echo [FGOCON] Checking required packages...
"%VPY%" -c "import PySide6.QtWidgets, mss, PIL" >nul 2>&1
if %errorlevel% equ 0 goto :mark_deps

echo.
echo [FGOCON] Installing dependencies...
echo [FGOCON] First run downloads PySide6 (~150 MB) and may take 1-3 minutes.
echo [FGOCON] Please keep this window open and stay connected to the internet.
echo.
"%VPY%" -m ensurepip --upgrade >nul 2>&1
"%VPY%" -m pip install --prefer-binary -r "requirements.txt"
if %errorlevel% equ 0 goto :verify_deps

echo.
echo [FGOCON] Full install failed. Retrying core packages without pygame-ce...
"%VPY%" -m pip install --prefer-binary "PySide6>=6.7.0,<7.0.0" "mss>=9.0.1" "Pillow>=10.3.0"
if %errorlevel% neq 0 goto :err_deps
echo [FGOCON] Note: pygame-ce was skipped (Xbox/XInput controllers still work).

:verify_deps
"%VPY%" -c "import PySide6.QtWidgets, mss, PIL"
if %errorlevel% neq 0 goto :err_deps

:mark_deps
echo ok>"%DEPS_MARK%"

:launch
echo [FGOCON] Starting FGOCON...
echo.
"%VPY%" "padgrid_pc.py"
set "APP_EXIT=%errorlevel%"
if not "%APP_EXIT%"=="0" goto :err_runtime
popd >nul 2>&1
exit /b 0

:err_dir
echo.
echo [Error] Could not open the FGOCON folder.
echo Please move the extracted folder to a simpler path (for example C:\FGOCON) and try again.
echo.
pause
exit /b 1

:err_missing_files
echo.
echo [Error] padgrid_pc.py was not found next to run.bat.
echo Please extract ALL files from the ZIP first (right-click ZIP ^> Extract All),
echo then open the pc-windows folder and double-click run.bat.
echo.
pause
popd >nul 2>&1
exit /b 1

:err_no_python
echo.
echo ==================================================
echo [Error] Python 3.10 or newer was not found on this PC.
echo.
echo Option 1 (if Python Install Manager is installed): Run this command:
echo   py install 3.12
echo.
echo Option 2 (recommended): Download Python 3.12 from:
echo   https://www.python.org/downloads/
echo   IMPORTANT: Check "Add python.exe to PATH" during setup.
echo.
echo Option 3: Run this command in Command Prompt or PowerShell:
echo   winget install Python.Python.3.12
echo.
echo After installing, close this window and double-click run.bat again.
echo (Or build FGOCON.exe via GitHub Actions - no Python required.)
echo ==================================================
echo.
pause
popd >nul 2>&1
exit /b 1

:err_venv
echo.
echo [Error] Failed to create the Python virtual environment (.venv).
echo Make sure you have write permission in this folder, or move it to C:\FGOCON.
echo.
pause
popd >nul 2>&1
exit /b 1

:err_deps
echo.
echo ==================================================
echo [Error] Failed to install required packages.
echo.
echo 1. Check your internet connection and antivirus/firewall.
echo 2. If you are using a very new or very old Python version, install Python 3.12
echo    from https://www.python.org/downloads/ , delete the .venv folder, and retry.
echo 3. Or check the error text above for details.
echo ==================================================
echo.
pause
popd >nul 2>&1
exit /b 1

:err_runtime
echo.
echo ==================================================
echo [Error] FGOCON exited with code %APP_EXIT%.
echo Please check the error message above, or open:
echo   %APPDATA%\PadGrid\crash.log
echo ==================================================
if exist "%DEPS_MARK%" del /f /q "%DEPS_MARK%" >nul 2>&1
echo.
pause
popd >nul 2>&1
exit /b %APP_EXIT%
