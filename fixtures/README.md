# Synthetic Test Fixtures

All files in this directory contain **100% synthetic data** created exclusively for automated testing:

- Domains use reserved documentation domains (`example.com`, `example.org` — RFC 2606).
- IPv4 addresses use documentation ranges (`192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24` — RFC 5737).
- IPv6 addresses use the documentation prefix (`2001:db8::/32` — RFC 3849).
- Card numbers use standard synthetic Luhn-valid test sequences (`4111...`, `5500...`) and Luhn-invalid negatives.
- Names, document numbers, and phone numbers are fabricated placeholders.

Never add real personal or confidential data to this directory.
