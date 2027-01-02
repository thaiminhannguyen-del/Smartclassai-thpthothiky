@echo off
rem Bam dup de chay giam sat bao luc. Dat tep nay trong D:\SCAI, canh camera_ip_bao_luc.py
cd /d "%~dp0"
"ai\Scripts\python.exe" camera_ip_bao_luc.py --model out_bao_luc --web https://smartclassai-thpthothiky.netlify.app --show
pause
