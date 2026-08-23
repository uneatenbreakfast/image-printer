netsh interface portproxy delete v4tov4 listenport=9001 listenaddress=0.0.0.0 2>nul
netsh interface portproxy add v4tov4 listenport=9001 listenaddress=0.0.0.0 connectaddress=172.30.232.64 connectport=5173
netsh advfirewall firewall delete rule name="image-printer-portproxy-9001" 2>nul
netsh advfirewall firewall add rule name="image-printer-portproxy-9001" dir=in action=allow protocol=TCP localport=9001
netsh interface portproxy show v4tov4
