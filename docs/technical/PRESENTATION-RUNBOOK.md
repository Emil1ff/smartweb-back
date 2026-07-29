# SmartWeb təqdimat ssenarisi

Bu sənəd lokal təqdimatdan əvvəl sistemi eyni qaydada hazırlamaq və əsas
məhsul axınını qısa, ardıcıl formada göstərmək üçündür.

## 1. Servisləri başladın

Backend qovluğunda yalnız infrastruktur servislərini başladın:

```powershell
docker compose up -d postgres redis
npm run start:dev
```

Frontend üçün ayrıca terminal açın:

```powershell
cd ..\smart-front
npm run dev
```

Docker daxilindəki `app` servisini lokal təqdimatla birlikdə qaldırmayın. Eyni
portda ikinci backend prosesi yarana bilər.

## 2. Təqdimat yoxlaması

Backend qovluğunda:

```powershell
npm run check:presentation
npm run audit:openapi
```

Hər iki əmr uğurlu bitmədən təqdimata başlamayın. Google və SMTP inteqrasiyasını
ayrıca göstərmək lazımdırsa:

```powershell
npm run check:integrations -- --google --smtp
```

SMTP hazırda Mailtrap Sandbox-a qoşulub. Bu rejim real Gmail inbox-a məktub
çatdırmır; məktubu Mailtrap inbox-da göstərmək lazımdır.

## 3. Demo axını

1. SmartWeb hesabına daxil olun.
2. **İş sahələrim** ekranında mövcud çoxpanelli layihəni açın.
3. **Sistem icmalı** ekranında panel, səhifə, cədvəl və əlaqə saylarını göstərin.
4. **Panellər və giriş** bölməsində auditoriyaların eyni sistem daxilində ayrı
   panellərdən istifadə etdiyini izah edin.
5. **Məlumat modeli** diaqramında cədvəlləri və ox istiqamətli əlaqələri
   göstərin.
6. **Səhifələr** bölməsində panel seçin və həmin panelə məxsus səhifə
   komponentlərini göstərin.
7. **Önizləmə və yayım** bölməsindən əvvəl önizləməni açın.
8. Canlı tətbiqdə panel dəyişdirin, siyahı səhifəsini açın və əlaqəli seçimlə
   yeni qeyd formasını göstərin.
9. Profil, bildiriş, istifadəçi və rol səhifələrinin tətbiqin öz idarəetmə
   qatına aid olduğunu vurğulayın.

## 4. Təqdimatdan əvvəl təhlükəsiz hazırlıq

- Demo zamanı istifadə ediləcək hesabı əvvəlcədən yoxlayın.
- `.env` fayllarını, tokenləri və SMTP parolunu ekranda açmayın.
- Silmə və canlıya yayım əməliyyatlarını yalnız əvvəlcədən hazırlanmış demo
  layihəsində edin.
- Browser zoom səviyyəsini `100%` saxlayın.
- Mailtrap, Google Console və database alətlərini ayrıca tab qrupunda saxlayın.
