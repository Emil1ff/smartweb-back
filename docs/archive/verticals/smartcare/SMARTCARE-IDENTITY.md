# RETIRED — SmartCare identity və care-team kontraktı

> Status: tarixi arxiv; current runtime contract deyil.
>
> SmartCare controller/service/config/UI səthləri generic SmartWeb core-dan
> çıxarılıb. Aşağıdakı mətn 2026-10-18 tarixində buraxılmış prototipin faktiki
> davranışını qoruyur və yeni implementasiya üçün source of truth sayılmır.
> Tarixi migration və cədvəllər phase 1-də yalnız data itkisini önləmək üçün
> inert saxlanılır; runtime onları biznes authority-si kimi istifadə etmir, yeni
> sətir/link yazmır, mutation etmir və response-a çıxarmır. Yalnız fail-closed
> migration guard minimal legacy config/reference metadata-sını oxuya bilər. Silinmə export,
> backup/restore yoxlaması və ayrıca təsdiqdən sonra forward-only migration ilə
> aparılacaq. Cari sərhəd üçün
> [ADR-0001](../../../adr/0001-vertical-agnostic-core.md)-ə baxın.

## Tarixi kontrakt

SmartCare klinik axınları generic application member və sərbəst JSON record-u
üzərində etibar qurmazdı. Pasiyent və həkim kimliyi application daxilində ayrıca,
tenant-safe profil ilə `ApplicationMembership`-ə bağlanırdı. Doctor–patient
əməliyyatı yalnız aktiv `CareTeamAssignment` ilə icazələndirilirdi.

## Domain modeli

```text
ApplicationMembership (active member)
  ├─ PatientProfile       (application-scoped MRN)
  └─ PractitionerProfile  (practitioner number, optional licence/specialty)

PatientProfile ── CareTeamAssignment ── PractitionerProfile
```

- Profil identifikatorları application daxilində unikal idi və böyük hərfə
  normallaşdırılırdı.
- Composite foreign key-lər `applicationId + membership/profileId` cütünü
  qoruyurdu; başqa tenant ID-si ilə əlaqə database səviyyəsində mümkün deyildi.
- Profil və assignment mutation-ları optimistic `version` tələb edirdi.
- Profil üçün delete endpoint yox idi. Profil `SUSPENDED` edilə bilirdi.
- Assignment silinmirdi; `ACTIVE -> ENDED` command-i `endedAt`, `endedBy` və
  səbəbi saxlayırdı. Eyni patient/practitioner cütü üçün birdən çox aktiv sətir
  partial unique index ilə bloklanırdı.
- Hər mutation application audit log-u və outbox event-i ilə eyni transaction-da
  commit olunurdu.

## Tarixi API

Bu yollar current runtime-da mövcud deyil:

```text
GET   /api/{lang}/applications/{applicationId}/smartcare/me
GET   /api/{lang}/applications/{applicationId}/smartcare/directory
PUT   /api/{lang}/applications/{applicationId}/smartcare/patients/{membershipId}
PUT   /api/{lang}/applications/{applicationId}/smartcare/practitioners/{membershipId}
POST  /api/{lang}/applications/{applicationId}/smartcare/care-team
PATCH /api/{lang}/applications/{applicationId}/smartcare/care-team/{assignmentId}/end
```

`me` yalnız cari aktiv member-in öz profilini və tərəf olduğu care-team
assignment-lərini qaytarırdı. `directory` və bütün command endpoint-ləri
application Owner/Root üçün idi. Request body-dəki membership/profile UUID-si
authorization sübutu sayılmırdı; hər resurs endpoint-in `applicationId` scope-u
daxilində yenidən yoxlanırdı.

## Tarixi appointment inteqrasiyası

Generic scheduling geriyə uyğun saxlanılmışdı. Appointment installation
config-də `requireCareRelationship=true` yalnız klinik application üçün açılırdı:

1. provider aktiv `PractitionerProfile`, customer aktiv `PatientProfile`
   daşımalı idi;
2. adi pasiyent yalnız slot vaxtında aktiv care-team assignment-ı olan həkimi
   görə və rezerv edə bilirdi;
3. booking/reschedule transaction-u relationship-i yenidən yoxlayır və
   `patientProfileId`/`practitionerProfileId`-ni appointment-a bağlayırdı;
4. confirm/check-in/complete/no-show zamanı relationship yenidən fail-closed
   yoxlanırdı;
5. Owner/Moderator care-team assignment qaydasını əməliyyat üçün bypass edə
   bilirdi, amma hər iki aktiv native profil yenə məcburi idi;
6. cancel təhlükəsizlik və patient autonomy üçün care-team sonradan bitsə də
   iştirakçılara açıq qalırdı.

Flag aktiv edilməzdən əvvəl application directory-si tam hazırlanmalı idi.
Əks halda provider/slot/command endpoint-ləri açıq error code ilə əməliyyatı
dayandırırdı; sistem səssizcə role-only authorization-a qayıtmırdı.

## Tarixi error sərhədləri

- `SMARTCARE_PATIENT_PROFILE_REQUIRED`
- `SMARTCARE_PRACTITIONER_PROFILE_REQUIRED`
- `SMARTCARE_CARE_RELATIONSHIP_REQUIRED`
- `SMARTCARE_PROFILE_SCOPE_INVALID`
- `SMARTCARE_ACTIVE_ASSIGNMENT_EXISTS`
- `SMARTCARE_*_VERSION_CONFLICT`

Bu prototip minimum-necessary clinical field policy, consent/break-glass,
Encounter və prescription snapshot-u həll etmirdi.

