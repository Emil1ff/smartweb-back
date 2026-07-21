# pgAdmin ilə production PostgreSQL-ə qoşulmaq

Production PostgreSQL internetə açıq deyil. pgAdmin database-ə Azure VM üzərindən
SSH tunnel ilə qoşulur.

## Production parolunu almaq

Windows PowerShell-də:

```powershell
ssh -i "C:\Users\vivex\Downloads\smartweb-demo-vm_key.pem" azureuser@20.204.252.231 "grep '^POSTGRES_PASSWORD=' /home/azureuser/smart-back/.env.production"
```

Çıxışdakı `POSTGRES_PASSWORD=` hissəsindən sonrakı dəyər pgAdmin-da database
parolu kimi istifadə edilir. Parolu repository-yə və ya sənədlərə yazmaq olmaz.

## pgAdmin server qeydiyyatı

`Register > Server` seçilir.

### General

```text
Name: SmartWeb Production
```

### Connection

```text
Host name/address: 127.0.0.1
Port: 5432
Maintenance database: smart_back
Username: smart_back
Password: production PostgreSQL parolu
Save password: aktiv
```

Connection hissəsində Azure public IP ünvanı yazılmır. PostgreSQL public internetə
açıq deyil və VM daxilində yalnız `127.0.0.1:5432` ünvanında əlçatandır.

### SSH Tunnel

```text
Use SSH tunneling: Yes
Tunnel host: 20.204.252.231
Tunnel port: 22
Username: azureuser
Authentication: Identity file
Identity file: C:\Users\vivex\Downloads\smartweb-demo-vm_key.pem
Passphrase: boş
```

Parametrlər daxil edildikdən sonra `Save` basılır.

## Alternativ: PowerShell tunnel

pgAdmin-ın daxili SSH tunnel-i əvəzinə PowerShell-də tunnel açmaq olar:

```powershell
ssh -N -L 5434:127.0.0.1:5432 -i "C:\Users\vivex\Downloads\smartweb-demo-vm_key.pem" azureuser@20.204.252.231
```

Bu terminal açıq saxlanılır və pgAdmin Connection belə qurulur:

```text
Host name/address: 127.0.0.1
Port: 5434
Maintenance database: smart_back
Username: smart_back
Password: production PostgreSQL parolu
```

Bu alternativdə pgAdmin-dakı `SSH Tunnel` söndürülmüş qalır.

## Təhlükəsizlik

- Azure NSG-də PostgreSQL portu `5432` açılmamalıdır.
- `.pem` private key və production parolu paylaşılmamalıdır.
- Production database-də `prisma migrate dev`, `prisma db push` və test seed-i
  işlədilməməlidir.
- `docker compose down -v` database volume-nu silə bilər və işlədilməməlidir.
