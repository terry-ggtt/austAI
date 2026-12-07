@echo off
netsh advfirewall firewall add rule name="AUST AI Hotspot 8787" dir=in action=allow protocol=TCP localip=192.168.43.130 localport=8787 remoteip=LocalSubnet profile=any
pause
