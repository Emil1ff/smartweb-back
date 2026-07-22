# Page builder

## Məqsəd

İstifadəçi PowerPoint rahatlığı ilə səhifə qurur, amma responsive və təhlükəsiz layout üçün tam pixel canvas əvəzinə strukturlaşdırılmış grid istifadə edilir.

## Page modeli

```text
Page
- applicationId, panelId
- key, name, slug, icon
- type: CUSTOM | DATA_TABLE | FORM | DETAIL | DASHBOARD | SYSTEM
- layout
- dataBindings
- accessPolicy
- seo/presentation
- status
```

Page slug panel daxilində unique-dir. `SYSTEM` page-in system key-i dəyişmir və normal delete edilmir.

Page panel context-indən yaradılır; istifadəçi creation modalında paneli ikinci dəfə seçmir. Aktiv page həmin
panelin navigation order-ına avtomatik daxil olur. Studio-da drag/drop ilə qurulan sıra növbəti preview/publish
runtime sidebar sırasıdır. RBAC aktivdirsə bootstrap icazəsiz navigation item-lərini serverdə filtr edir.

## Layout

12-column responsive grid:

```text
Desktop → 12 columns
Tablet  → 12 columns
Mobile  → stacked/default 12 columns
```

Hər component breakpoint üzrə `x`, `y`, `width`, `height`, visibility və order saxlayır. Builder overlap və unreachable mobile content-i validation ilə bloklayır.

## Page template-ləri

```text
Blank Page
Dashboard Page
Data Table Page
Create/Edit Form Page
Record Detail Page
Settings Page
Authentication Page
```

Template yalnız başlanğıc configuration-dur; istifadəçi sonradan dəyişə bilər.

## Component registry

MVP komponentləri:

```text
Heading, Text, Image, Divider
Button, Link, Tabs, Modal Trigger
Table, Form, Detail View
Statistic Card, Chart
Search, Filter Panel
Related Records
```

Component registry hər komponent üçün bunları müəyyən edir:

- version və config schema;
- qəbul etdiyi data source;
- event/action-lar;
- responsive davranış;
- permission binding;
- validation və migration function-u.

Arbitrary JavaScript/HTML MVP-də qadağandır. Gələcək custom component sandbox/plugin kontraktı ilə əlavə edilir.

## Data binding

Table component DataModel-i göstərir:

```text
sourceModel
visibleColumns
filters/sort/search
pagination
row actions
record scope
```

Form component:

```text
mode: CREATE | UPDATE
sourceModel
fields/layout
validation display
submit action
success behavior
```

Relation field mövcuddursa builder uyğun Select/Lookup/Related Records komponentlərini təklif edir.

Record-lar universal Studio `Məlumatlar` səhifəsində idarə edilmir. Data Table/Form/Detail page-ləri yaradılmış
application runtime-da record CRUD səthidir. Studio schema və page configuration qurur; runtime business data ilə
işləyir.

Studio, Preview Runtime və Published Runtime sərhədi [BUILDER-STUDIO-UX.md](BUILDER-STUDIO-UX.md)-də normativdir.

## Action sistemi

Button və table action bir typed action-a bağlanır:

```text
NAVIGATE
OPEN_MODAL
CREATE_RECORD
UPDATE_RECORD
DELETE_RECORD
EXPORT
TRIGGER_AUTOMATION (future)
```

UI visibility təhlükəsizlik deyil. Mutation action backend-də yenidən permission və record scope yoxlamasından keçir.

## Builder history

Draft editor undo/redo üçün command history saxlayır. Autosave optimistic version ilə işləyir; iki tab/user conflict olduqda səssiz overwrite etmir. Realtime multiplayer editing MVP-dən kənardır.

## Validation

Publish-dən əvvəl bunlar yoxlanılır:

- broken page/navigation link;
- silinmiş model/field binding-i;
- invalid relation;
- unreachable default route;
- missing required configuration;
- permission/feature entitlement ziddiyyəti;
- mobile layout problemi;
- system page invariant-i.
