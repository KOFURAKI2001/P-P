@echo off
setlocal
title FGOCON - Build EXE
set "PYTHONUTF8=1"
set "PIP_DISABLE_PIP_VERSION_CHECK=1"

pushd "%~dp0" >nul 2>&1
if %errorlevel% neq 0 goto :err_dir

if not exist "padgrid_pc.spec" goto :err_missing_files

echo ==================================================
echo   FGOCON - Build FGOCON.exe
echo ==================================================
echo.

set "VPY=.venv\Scripts\python.exe"
set "CHK=%TEMP%\fgocon_pychk.txt"
set "PY_CMD="
set "PY_ARG="

if exist "%VPY%" goto :check_existing_venv
goto :find_python

:check_existing_venv
"%VPY%" -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>&1
if %errorlevel% equ 0 goto :install_deps
echo [Build] Existing .venv is invalid or older than Python 3.10. Recreating...
rmdir /s /q ".venv" >nul 2>&1
goto :find_python

:find_python
echo [Build] Searching for Python 3.10 or newer...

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
echo [Build] Found Python:
"%PY_CMD%" %PY_ARG% --version
echo [Build] Creating virtual environment (.venv)...
if exist ".venv" rmdir /s /q ".venv" >nul 2>&1
"%PY_CMD%" %PY_ARG% -m venv ".venv"
if %errorlevel% neq 0 goto :err_venv
if not exist "%VPY%" goto :err_venv

:install_deps
echo [Build] Installing dependencies and PyInstaller...
"%VPY%" -m ensurepip --upgrade >nul 2>&1
"%VPY%" -m pip install --prefer-binary -r "requirements.txt" pyinstaller
if %errorlevel% neq 0 goto :err_deps

echo.
echo [Build] Running PyInstaller...
"%VPY%" -m PyInstaller --noconfirm --clean "padgrid_pc.spec"
if %errorlevel% neq 0 goto :err_build

echo.
echo ==================================================
echo [Done] Built dist\FGOCON.exe
echo ==================================================
echo.
pause
popd >nul 2>&1
exit /b 0

:err_dir
echo [Error] Could not open the FGOCON folder.
pause
exit /b 1

:err_missing_files
echo [Error] padgrid_pc.spec was not found. Please extract ALL files from the ZIP first.
pause
popd >nul 2>&1
exit /b 1

:err_no_python
echo [Error] Python 3.10 or newer was not found.
echo Run "py install 3.12" (if Python Install Manager is installed),
echo or install Python 3.12 from https://www.python.org/downloads/ (check "Add python.exe to PATH").
pause
popd >nul 2>&1
exit /b 1

:err_venv
echo [Error] Failed to create .venv.
pause
popd >nul 2>&1
exit /b 1

:err_deps
echo [Error] Failed to install dependencies or PyInstaller.
pause
popd >nul 2>&1
exit /b 1

:err_build
echo [Error] PyInstaller build failed. Check the messages above.
pause
popd >nul 2>&1
exit /b 1
