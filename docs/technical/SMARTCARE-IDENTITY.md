# SmartCare identity və care-team kontraktı

SmartCare klinik axınları generic application member və sərbəst JSON record-u
üzərində etibar qurmaz. Pasiyent və həkim kimliyi application daxilində ayrıca,
tenant-safe profil ilə `ApplicationMembership`-ə bağlanır. Doctor–patient
əməliyyatı yalnız aktiv `CareTeamAssignment` ilə icazələndirilir.

## Domain modeli

```text
ApplicationMembership (active member)
  ├─ PatientProfile       (application-scoped MRN)
  └─ PractitionerProfile  (practitioner number, optional licence/specialty)

PatientProfile ── CareTeamAssignment ── PractitionerProfile
```

- Profil identifikatorları application daxilində unikaldır və böyük hərfə
  normallaşdırılır.
- Composite foreign key-lər `applicationId + membership/profileId` cütünü
  qoruyur; başqa tenant ID-si ilə əlaqə database səviyyəsində mümkün deyil.
- Profil və assignment mutation-ları optimistic `version` tələb edir.
- Profil üçün delete endpoint yoxdur. Profil `SUSPENDED` edilə bilər.
- Assignment silinmir; `ACTIVE -> ENDED` command-i `endedAt`, `endedBy` və
  səbəbi saxlayır. Eyni patient/practitioner cütü üçün birdən çox aktiv sətir
  partial unique index ilə bloklanır.
- Hər mutation application audit log-u və outbox event-i ilə eyni transaction-da
  commit olunur.

## API

```text
GET   /api/{lang}/applications/{applicationId}/smartcare/me
GET   /api/{lang}/applications/{applicationId}/smartcare/directory
PUT   /api/{lang}/applications/{applicationId}/smartcare/patients/{membershipId}
PUT   /api/{lang}/applications/{applicationId}/smartcare/practitioners/{membershipId}
POST  /api/{lang}/applications/{applicationId}/smartcare/care-team
PATCH /api/{lang}/applications/{applicationId}/smartcare/care-team/{assignmentId}/end
```

`me` yalnız cari aktiv member-in öz profilini və tərəf olduğu care-team
assignment-lərini qaytarır. `directory` və bütün command endpoint-ləri application
Owner/Root üçündür. Request body-dəki membership/profile UUID-si authorization
sübutu sayılmır; hər resurs endpoint-in `applicationId` scope-u daxilində yenidən
yoxlanır.

## Appointment inteqrasiyası

Generic scheduling geriyə uyğun qalır. Appointment installation config-də
`requireCareRelationship=true` yalnız klinik application üçün açılır:

1. provider aktiv `PractitionerProfile`, customer aktiv `PatientProfile`
   daşımalıdır;
2. adi pasiyent yalnız slot vaxtında aktiv care-team assignment-ı olan həkimi
   görə və rezerv edə bilər;
3. booking/reschedule transaction-u relationship-i yenidən yoxlayır və
   `patientProfileId`/`practitionerProfileId`-ni appointment-a bağlayır;
4. confirm/check-in/complete/no-show zamanı relationship yenidən fail-closed
   yoxlanır;
5. Owner/Moderator care-team assignment qaydasını əməliyyat üçün bypass edə
   bilər, amma hər iki aktiv native profil yenə məcburidir;
6. cancel təhlükəsizlik və patient autonomy üçün care-team sonradan bitsə də
   iştirakçılara açıq qalır.

Flag aktiv edilməzdən əvvəl application directory-si tam hazırlanmalıdır.
Əks halda provider/slot/command endpoint-ləri açıq error code ilə əməliyyatı
dayandırır; sistem səssizcə role-only authorization-a qayıtmır.

## Error sərhədləri

- `SMARTCARE_PATIENT_PROFILE_REQUIRED`
- `SMARTCARE_PRACTITIONER_PROFILE_REQUIRED`
- `SMARTCARE_CARE_RELATIONSHIP_REQUIRED`
- `SMARTCARE_PROFILE_SCOPE_INVALID`
- `SMARTCARE_ACTIVE_ASSIGNMENT_EXISTS`
- `SMARTCARE_*_VERSION_CONFLICT`

Bu mərhələ minimum-necessary clinical field policy, consent/break-glass,
Encounter və prescription snapshot-u həll etmir. Həmin əməliyyatlar bu identity
authority-si üzərində ayrıca bounded context kimi qurulmalıdır.
