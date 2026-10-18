import { Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { resolveLanguage } from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import type { ListCapabilityCatalogDto } from '@/modules/capabilities/dto/capability-catalog.dto';
import {
  type CapabilityBindingRequirement,
  type CapabilityCategory,
  type CapabilityDefinition,
  type CapabilityLocalizedText,
  type CapabilityProvider,
  type CapabilityValidationIssue,
  type PresentedCapabilityDefinition,
} from '@/modules/capabilities/interfaces/capability-provider.interface';

const t = (az: string, en: string, ru: string): CapabilityLocalizedText => ({
  az,
  en,
  ru,
});

interface DefinitionSeed {
  key: string;
  category: CapabilityCategory;
  name: CapabilityLocalizedText;
  description: CapabilityLocalizedText;
  feature: CapabilityLocalizedText;
}

interface PlannedDefinitionSeed extends DefinitionSeed {
  requirement: CapabilityLocalizedText;
  configKeys: string[];
  panelBinding?: CapabilityBindingRequirement;
  roleBinding?: CapabilityBindingRequirement;
  requiresRbac?: boolean;
}

const core = (seed: DefinitionSeed): CapabilityDefinition => ({
  ...seed,
  currentVersion: 1,
  features: [seed.feature],
  requirements: [
    t(
      'SmartWeb tərəfindən avtomatik idarə olunur.',
      'Managed automatically by SmartWeb.',
      'Автоматически управляется SmartWeb.',
    ),
  ],
  availability: 'CORE',
  installable: false,
  providerRegistered: false,
  platformEnabled: true,
  requiresRbac: ['SECURITY', 'DATA', 'DOCUMENTS'].includes(seed.category),
  panelBinding: 'NONE',
  roleBinding: 'NONE',
  configKeys: [],
  secretKeysForbidden: true,
});

const planned = (seed: PlannedDefinitionSeed): CapabilityDefinition => ({
  ...seed,
  currentVersion: 1,
  features: [seed.feature],
  requirements: [seed.requirement],
  availability: 'PLANNED',
  installable: false,
  providerRegistered: false,
  platformEnabled: true,
  requiresRbac: seed.requiresRbac ?? true,
  panelBinding: seed.panelBinding ?? 'REQUIRED',
  roleBinding: seed.roleBinding ?? 'REQUIRED',
  secretKeysForbidden: true,
});

const available = (
  seed: PlannedDefinitionSeed,
  availability: 'AVAILABLE' | 'BETA' = 'AVAILABLE',
): CapabilityDefinition => ({
  ...seed,
  currentVersion: 1,
  features: [seed.feature],
  requirements: [seed.requirement],
  availability,
  installable: false,
  providerRegistered: false,
  platformEnabled: true,
  requiresRbac: seed.requiresRbac ?? true,
  panelBinding: seed.panelBinding ?? 'REQUIRED',
  roleBinding: seed.roleBinding ?? 'REQUIRED',
  secretKeysForbidden: true,
});

const DEFINITIONS: readonly CapabilityDefinition[] = [
  core({
    key: 'core.identity',
    category: 'IDENTITY',
    name: t(
      'İdentifikasiya və giriş',
      'Identity and sign-in',
      'Идентификация и вход',
    ),
    description: t(
      'Qeydiyyat, giriş, sessiyalar, OAuth, 2FA və QR giriş nüvəsi.',
      'Registration, sign-in, sessions, OAuth, 2FA and QR sign-in core.',
      'Ядро регистрации, входа, сессий, OAuth, 2FA и входа по QR.',
    ),
    feature: t(
      'Sessiya və cihaz nəzarəti',
      'Session and device control',
      'Контроль сессий и устройств',
    ),
  }),
  core({
    key: 'core.application-rbac',
    category: 'SECURITY',
    name: t(
      'Tətbiq rolları və icazələr',
      'Application roles and permissions',
      'Роли и разрешения приложения',
    ),
    description: t(
      'Hər sistem üçün təcrid edilmiş rol, icazə və panel auditoriyası.',
      'Isolated roles, permissions and panel audiences for every system.',
      'Изолированные роли, разрешения и аудитории панелей для каждой системы.',
    ),
    feature: t(
      'Rol əsaslı panel girişi',
      'Role-based panel access',
      'Доступ к панелям по ролям',
    ),
  }),
  core({
    key: 'core.data-model',
    category: 'DATA',
    name: t('Məlumat modeli', 'Data model', 'Модель данных'),
    description: t(
      'Cədvəllər, sahələr, əlaqələr, diaqram və PostgreSQL sxem ixracı.',
      'Tables, fields, relations, diagrams and PostgreSQL schema export.',
      'Таблицы, поля, связи, диаграммы и экспорт схемы PostgreSQL.',
    ),
    feature: t(
      'Vizual əlaqə diaqramı',
      'Visual relation diagram',
      'Визуальная диаграмма связей',
    ),
  }),
  core({
    key: 'core.records',
    category: 'DATA',
    name: t('Dinamik qeydlər', 'Dynamic records', 'Динамические записи'),
    description: t(
      'Yaradılmış modellər üzrə təhlükəsiz CRUD və əlaqəli seçimlər.',
      'Secure CRUD and relational selectors for generated models.',
      'Безопасный CRUD и связанные селекторы для созданных моделей.',
    ),
    feature: t(
      'Sahiblik və əlaqə nəzarəti',
      'Ownership and relation controls',
      'Контроль владения и связей',
    ),
  }),
  core({
    key: 'core.dashboard-builder',
    category: 'CONTENT',
    name: t('Dashboard qurucusu', 'Dashboard builder', 'Конструктор панелей'),
    description: t(
      'Çoxpanelli sistemlər, səhifələr, komponentlər və menyular.',
      'Multi-panel systems, pages, components and menus.',
      'Многопанельные системы, страницы, компоненты и меню.',
    ),
    feature: t('Panel auditoriyaları', 'Panel audiences', 'Аудитории панелей'),
  }),
  core({
    key: 'core.landing-builder',
    category: 'CONTENT',
    name: t(
      'Landing sayt qurucusu',
      'Landing site builder',
      'Конструктор лендингов',
    ),
    description: t(
      'Eyni tətbiq daxilində açıq və ya məxfi landing səthi.',
      'A public or private landing surface inside the same application.',
      'Публичная или приватная посадочная поверхность внутри приложения.',
    ),
    feature: t(
      'Önizləmə, SEO və yayım',
      'Preview, SEO and publishing',
      'Предпросмотр, SEO и публикация',
    ),
  }),
  core({
    key: 'core.notifications',
    category: 'COMMUNICATION',
    name: t('Canlı bildirişlər', 'Live notifications', 'Живые уведомления'),
    description: t(
      'Tətbiqdaxili bildiriş qutusu və real vaxt çatdırılması.',
      'In-app notification inbox and real-time delivery.',
      'Встроенный центр уведомлений и доставка в реальном времени.',
    ),
    feature: t('Oxunma vəziyyəti', 'Read state', 'Статус прочтения'),
  }),
  core({
    key: 'core.files',
    category: 'DOCUMENTS',
    name: t('Fayl və media', 'Files and media', 'Файлы и медиа'),
    description: t(
      'Tətbiqə məxsus fayl yükləmə, emal və giriş nəzarəti.',
      'Application-scoped uploads, processing and access control.',
      'Загрузка, обработка и контроль доступа к файлам приложения.',
    ),
    feature: t(
      'Tətbiq təcridi',
      'Application isolation',
      'Изоляция приложения',
    ),
  }),
  core({
    key: 'core.audit',
    category: 'SECURITY',
    name: t('Audit jurnalı', 'Audit log', 'Журнал аудита'),
    description: t(
      'Əhəmiyyətli əməliyyatların dəyişdirilməz izləmə izi.',
      'An immutable trace of important operations.',
      'Неизменяемый след важных операций.',
    ),
    feature: t(
      'İstifadəçi və resurs izi',
      'Actor and resource trace',
      'След пользователя и ресурса',
    ),
  }),
  core({
    key: 'core.domains-publishing',
    category: 'CONTENT',
    name: t('Domen və yayım', 'Domains and publishing', 'Домены и публикация'),
    description: t(
      'Versiyalı yayım, önizləmə və xüsusi domenlər.',
      'Versioned publishing, preview and custom domains.',
      'Версионная публикация, предпросмотр и собственные домены.',
    ),
    feature: t(
      'Dəyişdirilməz yayım versiyası',
      'Immutable release version',
      'Неизменяемая версия публикации',
    ),
  }),
  planned({
    key: 'communication.video-calls',
    category: 'COMMUNICATION',
    name: t(
      'Video və audio görüşlər',
      'Video and audio calls',
      'Видео- и аудиозвонки',
    ),
    description: t(
      'Seçilmiş rollar və əlaqəli istifadəçilər arasında WebRTC görüşləri.',
      'WebRTC meetings between selected roles and related users.',
      'WebRTC-встречи между выбранными ролями и связанными пользователями.',
    ),
    feature: t(
      'Həkim–pasiyent kimi əlaqə qaydaları',
      'Relationship rules such as doctor–patient',
      'Правила связей, например врач–пациент',
    ),
    requirement: t(
      'STUN/TURN və siqnallaşma provayderi hazırlanmalıdır.',
      'STUN/TURN and signaling provider must be implemented.',
      'Необходимо реализовать STUN/TURN и провайдер сигнализации.',
    ),
    configKeys: ['allowAudioOnly', 'callTimeoutSeconds', 'relationshipPolicy'],
  }),
  planned({
    key: 'communication.realtime-chat',
    category: 'COMMUNICATION',
    name: t('Real vaxt söhbəti', 'Real-time chat', 'Чат в реальном времени'),
    description: t(
      'Rol və biznes əlaqələri ilə məhdudlaşdırılan yazışmalar.',
      'Messaging constrained by roles and business relationships.',
      'Сообщения с ограничением по ролям и бизнес-связям.',
    ),
    feature: t(
      'Şəxsi və qrup kanalları',
      'Direct and group channels',
      'Личные и групповые каналы',
    ),
    requirement: t(
      'Mesaj və real vaxt provayderi hazırlanmalıdır.',
      'Message and real-time provider must be implemented.',
      'Необходимо реализовать провайдер сообщений и реального времени.',
    ),
    configKeys: ['retentionDays', 'attachmentsEnabled', 'relationshipPolicy'],
  }),
  available(
    {
      key: 'scheduling.appointments',
      category: 'SCHEDULING',
      name: t(
        'Randevu və təqvim',
        'Appointments and calendar',
        'Записи и календарь',
      ),
      description: t(
        'Mövcudluq, vaxt aralığı, rezervasiya və ləğv axını.',
        'Availability, time slots, booking and cancellation workflow.',
        'Доступность, временные слоты, бронирование и отмена.',
      ),
      feature: t(
        'Rol əsaslı rezervasiya',
        'Role-aware booking',
        'Бронирование с учетом ролей',
      ),
      requirement: t(
        'Ayrı provider/customer rolları və ən azı bir panel seçilməlidir.',
        'Separate provider/customer roles and at least one panel are required.',
        'Требуются отдельные роли поставщика/клиента и как минимум одна панель.',
      ),
      configKeys: [
        'timezone',
        'slotMinutes',
        'cancellationWindowMinutes',
        'checkInEarlyMinutes',
        'checkInLateMinutes',
        'requireCareRelationship',
      ],
    },
    'BETA',
  ),
  planned({
    key: 'communication.reminders',
    category: 'COMMUNICATION',
    name: t(
      'E-poçt, SMS və push xatırlatmaları',
      'Email, SMS and push reminders',
      'Напоминания по email, SMS и push',
    ),
    description: t(
      'Hadisələrə bağlı çoxkanallı bildiriş qaydaları.',
      'Event-driven multi-channel notification rules.',
      'Многоканальные уведомления на основе событий.',
    ),
    feature: t(
      'Şablon, dil və təkrar cəhd',
      'Templates, locale and retries',
      'Шаблоны, язык и повторные попытки',
    ),
    requirement: t(
      'Çatdırılma provayderi hazırlanmalıdır.',
      'A delivery provider must be implemented.',
      'Необходимо реализовать провайдер доставки.',
    ),
    configKeys: ['channels', 'defaultLocale', 'quietHours'],
    panelBinding: 'OPTIONAL',
    roleBinding: 'OPTIONAL',
  }),
  planned({
    key: 'automation.webhooks',
    category: 'AUTOMATION',
    name: t(
      'Webhook və avtomatlaşdırma',
      'Webhooks and automation',
      'Вебхуки и автоматизация',
    ),
    description: t(
      'Tətbiq hadisələrini imzalı webhook-lara ötürür.',
      'Routes application events to signed webhooks.',
      'Направляет события приложения в подписанные вебхуки.',
    ),
    feature: t(
      'Filtr, imza və təkrar cəhd',
      'Filters, signing and retries',
      'Фильтры, подпись и повторные попытки',
    ),
    requirement: t(
      'Webhook çatdırılma provayderi hazırlanmalıdır.',
      'Webhook delivery provider must be implemented.',
      'Необходимо реализовать доставку вебхуков.',
    ),
    configKeys: [
      'endpointUrl',
      'eventTypes',
      'retryPolicy',
      'signingKeyReferenceId',
    ],
    panelBinding: 'OPTIONAL',
    roleBinding: 'OPTIONAL',
  }),
  planned({
    key: 'automation.forms-approvals',
    category: 'AUTOMATION',
    name: t(
      'Formalar və təsdiq axınları',
      'Forms and approvals',
      'Формы и согласования',
    ),
    description: t(
      'Mərhələli forma, tapşırıq, təsdiq və eskalasiya axınları.',
      'Multi-step forms, tasks, approval and escalation flows.',
      'Многоэтапные формы, задачи, согласование и эскалация.',
    ),
    feature: t(
      'Rol əsaslı təsdiqçilər',
      'Role-based approvers',
      'Согласующие по ролям',
    ),
    requirement: t(
      'İş axını mühərriki hazırlanmalıdır.',
      'Workflow engine must be implemented.',
      'Необходимо реализовать движок процессов.',
    ),
    configKeys: ['workflowDefinitions', 'defaultDueHours'],
  }),
  available(
    {
      key: 'commerce.payments-billing',
      category: 'COMMERCE',
      name: t(
        'Ödəniş və fakturalar',
        'Payments and invoicing',
        'Платежи и счета',
      ),
      description: t(
        'Ödəniş tələbi, faktura, geri ödəniş və provayder hadisələri.',
        'Payment requests, invoices, refunds and provider events.',
        'Платежные запросы, счета, возвраты и события провайдера.',
      ),
      feature: t(
        'Faktura həyat dövrü',
        'Invoice lifecycle',
        'Жизненный цикл счета',
      ),
      requirement: t(
        'Root qlobal funksiyanı və workspace commerce icazəsini aktiv etməlidir.',
        'Root must enable both the global capability and workspace commerce.',
        'Root должен включить глобальную возможность и commerce рабочего пространства.',
      ),
      configKeys: [
        'currency',
        'paymentProvider',
        'paymentMode',
        'collectBillingAddress',
      ],
      panelBinding: 'OPTIONAL',
      roleBinding: 'OPTIONAL',
      requiresRbac: false,
    },
    'BETA',
  ),
  available(
    {
      key: 'analytics.reports-export',
      category: 'ANALYTICS',
      name: t('Hesabat və ixrac', 'Reports and export', 'Отчеты и экспорт'),
      description: t(
        'İcazələrə uyğun real qeydlərin CSV və JSON ixracı.',
        'Permission-aware CSV and JSON export of live records.',
        'Экспорт реальных записей в CSV и JSON с учетом разрешений.',
      ),
      feature: t(
        'İcazə əsaslı məlumat sahəsi',
        'Permission-scoped data',
        'Данные с учетом разрешений',
      ),
      requirement: t(
        'İxrac edilən model üçün baxış icazəsi tələb olunur.',
        'View permission is required for the exported model.',
        'Для экспортируемой модели требуется разрешение на просмотр.',
      ),
      configKeys: ['defaultFormat', 'maxRows'],
    },
    'BETA',
  ),
  available(
    {
      key: 'search.application-search',
      category: 'SEARCH',
      name: t(
        'Tətbiqdaxili axtarış',
        'Application search',
        'Поиск по приложению',
      ),
      description: t(
        'İcazə və sahiblik qaydalarını qoruyan çoxmodel axtarışı.',
        'Cross-model search that preserves permissions and ownership.',
        'Поиск по нескольким моделям с учетом разрешений и владения.',
      ),
      feature: t(
        'Çoxmodel və icazə əsaslı nəticələr',
        'Cross-model permission-scoped results',
        'Результаты по нескольким моделям с учетом разрешений',
      ),
      requirement: t(
        'Axtarılacaq modellərdə searchable sahələr və View icazəsi olmalıdır.',
        'Configured models require searchable fields and View permission.',
        'В моделях должны быть поля поиска и разрешение View.',
      ),
      configKeys: ['modelKeys', 'resultLimit'],
      panelBinding: 'OPTIONAL',
      roleBinding: 'OPTIONAL',
    },
    'BETA',
  ),
  planned({
    key: 'location.maps',
    category: 'LOCATION',
    name: t(
      'Xəritə və geolokasiya',
      'Maps and geolocation',
      'Карты и геолокация',
    ),
    description: t(
      'Ünvan axtarışı, xəritə, koordinat və məsafə hesabı.',
      'Address lookup, maps, coordinates and distance calculation.',
      'Поиск адресов, карты, координаты и расчет расстояния.',
    ),
    feature: t('Xəritə və markerlər', 'Maps and markers', 'Карты и маркеры'),
    requirement: t(
      'Xəritə provayderi hazırlanmalıdır.',
      'Map provider must be implemented.',
      'Необходимо реализовать провайдер карт.',
    ),
    configKeys: [
      'provider',
      'defaultCenter',
      'defaultZoom',
      'credentialReferenceId',
    ],
    requiresRbac: false,
    roleBinding: 'OPTIONAL',
  }),
  planned({
    key: 'documents.pdf-esign',
    category: 'DOCUMENTS',
    name: t(
      'PDF və elektron imza',
      'PDF and electronic signature',
      'PDF и электронная подпись',
    ),
    description: t(
      'Sənəd yaradılması, imza tələbi və imza auditi.',
      'Document generation, signature requests and signature audit.',
      'Создание документов, запросы подписи и аудит подписания.',
    ),
    feature: t(
      'Şablondan PDF və imza axını',
      'Template PDF and signature workflow',
      'PDF по шаблону и процесс подписания',
    ),
    requirement: t(
      'Sənəd və imza provayderi hazırlanmalıdır.',
      'Document and signature provider must be implemented.',
      'Необходимо реализовать провайдер документов и подписей.',
    ),
    configKeys: ['templateIds', 'signatureProvider', 'credentialReferenceId'],
    panelBinding: 'OPTIONAL',
  }),
  planned({
    key: 'integration.external-api',
    category: 'INTEGRATION',
    name: t(
      'Xarici API bağlantısı',
      'External API connector',
      'Подключение внешнего API',
    ),
    description: t(
      'Credential istinadları ilə idarə olunan xarici API əməliyyatları.',
      'Managed external API operations using credential references.',
      'Управляемые операции внешнего API со ссылками на учетные данные.',
    ),
    feature: t(
      'İcazəli host və əməliyyatlar',
      'Allowed hosts and operations',
      'Разрешенные хосты и операции',
    ),
    requirement: t(
      'Təhlükəsiz inteqrasiya icraçısı hazırlanmalıdır.',
      'A secure integration executor must be implemented.',
      'Необходимо реализовать безопасный исполнитель интеграций.',
    ),
    configKeys: ['baseUrl', 'allowedOperations', 'credentialReferenceId'],
    panelBinding: 'OPTIONAL',
    roleBinding: 'OPTIONAL',
  }),
] as const;

@Injectable()
export class CapabilityRegistryService implements OnModuleInit {
  private readonly providers = new Map<string, CapabilityProvider>();
  /**
   * Local catalog projection of Root-disabled keys. Missing ⇒ enabled.
   * This is not a runtime authorization boundary: another API instance can
   * update platform policy, so runtime execution checks the database directly.
   */
  private readonly platformDisabled = new Set<string>();

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    await this.refreshPlatformPolicies();
  }

  async refreshPlatformPolicies(): Promise<void> {
    const rows = await this.prisma.platformCapabilityPolicy.findMany({
      where: { status: 'DISABLED' },
      select: { capabilityKey: true },
    });
    this.platformDisabled.clear();
    for (const row of rows) this.platformDisabled.add(row.capabilityKey);
  }

  setPlatformDisabled(capabilityKey: string, disabled: boolean): void {
    if (disabled) this.platformDisabled.add(capabilityKey);
    else this.platformDisabled.delete(capabilityKey);
  }

  isPlatformEnabled(capabilityKey: string): boolean {
    return !this.platformDisabled.has(capabilityKey);
  }

  /** Raw catalog seeds (without provider/platform effective flags). */
  seeds(): readonly CapabilityDefinition[] {
    return DEFINITIONS;
  }

  catalog(lang: string, query: ListCapabilityCatalogDto = {}) {
    const language = resolveLanguage(lang);
    const search = query.search?.trim().toLocaleLowerCase(language);
    const items = DEFINITIONS.map((item) => this.effective(item))
      .filter((item) => !query.category || item.category === query.category)
      .filter(
        (item) =>
          !query.availability || item.availability === query.availability,
      )
      .filter(
        (item) =>
          query.installable === undefined ||
          item.installable === query.installable,
      )
      .map((item) => this.present(item, language))
      .filter((item) => {
        if (!search) return true;
        return [
          item.key,
          item.name,
          item.description,
          item.category,
          ...item.features,
        ].some((value) => value.toLocaleLowerCase(language).includes(search));
      })
      .sort((a, b) => {
        const rank =
          this.availabilityRank(a.availability) -
          this.availabilityRank(b.availability);
        return rank || a.name.localeCompare(b.name, language);
      });

    return {
      success: true,
      language,
      domain: 'capability-catalog',
      data: {
        items,
        total: items.length,
        contractVersion: 1,
        policy: {
          coreFeaturesAreAlwaysEnabled: true,
          plannedFeaturesAreNotInstallable: true,
          providerRequiredForInstallation: true,
          platformPolicyCanDisableInstallable: true,
          rawSecretsAcceptedInConfig: false,
        },
      },
    };
  }

  list(lang: string, query: ListCapabilityCatalogDto = {}) {
    return this.catalog(lang, query);
  }

  get(lang: string, key: string) {
    const definition = this.definition(key);
    if (!definition) {
      throw new NotFoundException({
        code: 'CAPABILITY_NOT_FOUND',
        message: 'Capability catalog item was not found.',
      });
    }
    return {
      success: true,
      language: resolveLanguage(lang),
      domain: 'capability-catalog',
      data: { capability: this.present(definition, lang) },
    };
  }

  definition(key: string): CapabilityDefinition | undefined {
    const definition = DEFINITIONS.find((item) => item.key === key);
    return definition ? this.effective(definition) : undefined;
  }

  present(
    definition: CapabilityDefinition,
    lang: string,
  ): PresentedCapabilityDefinition {
    const language = resolveLanguage(lang);
    return {
      ...definition,
      name: definition.name[language],
      description: definition.description[language],
      features: definition.features.map((feature) => feature[language]),
      requirements: definition.requirements.map(
        (requirement) => requirement[language],
      ),
    };
  }

  registerProvider(provider: CapabilityProvider): void {
    const definition = DEFINITIONS.find((item) => item.key === provider.key);
    if (!definition) {
      throw new Error(
        `Capability provider "${provider.key}" has no catalog definition.`,
      );
    }
    if (!['AVAILABLE', 'BETA'].includes(definition.availability)) {
      throw new Error(
        `Capability "${provider.key}" is ${definition.availability} and cannot register an installable provider.`,
      );
    }
    if (
      !Number.isInteger(provider.version) ||
      provider.version < definition.currentVersion
    ) {
      throw new Error(
        `Capability provider "${provider.key}" has an unsupported version.`,
      );
    }
    if (this.providers.has(provider.key)) {
      throw new Error(
        `Capability provider "${provider.key}" is already registered.`,
      );
    }
    this.providers.set(provider.key, provider);
  }

  provider(key: string): CapabilityProvider | undefined {
    return this.providers.get(key);
  }

  validateConfig(
    definition: CapabilityDefinition,
    config: Record<string, unknown>,
  ): CapabilityValidationIssue[] {
    const issues: CapabilityValidationIssue[] = [];
    if (!this.isPlainObject(config)) {
      return [
        {
          path: 'config',
          code: 'CAPABILITY_CONFIG_INVALID',
          message: 'Capability config must be a JSON object.',
        },
      ];
    }

    let serializedLength = 0;
    try {
      serializedLength = Buffer.byteLength(JSON.stringify(config), 'utf8');
    } catch {
      issues.push({
        path: 'config',
        code: 'CAPABILITY_CONFIG_NOT_SERIALIZABLE',
        message: 'Capability config must be JSON serializable.',
      });
    }
    if (serializedLength > 32_768) {
      issues.push({
        path: 'config',
        code: 'CAPABILITY_CONFIG_TOO_LARGE',
        message: 'Capability config cannot exceed 32 KiB.',
      });
    }
    for (const key of Object.keys(config)) {
      if (!definition.configKeys.includes(key)) {
        issues.push({
          path: `config.${key}`,
          code: 'CAPABILITY_CONFIG_KEY_UNSUPPORTED',
          message: `Config key "${key}" is not supported by this capability.`,
        });
      }
    }
    this.findForbiddenSecrets(config, 'config', issues);
    const provider = this.providers.get(definition.key);
    if (provider?.validateConfig) {
      issues.push(...provider.validateConfig(config));
    }
    return issues;
  }

  private effective(definition: CapabilityDefinition): CapabilityDefinition {
    const providerRegistered = this.providers.has(definition.key);
    const platformEnabled =
      definition.availability === 'CORE' ||
      !this.platformDisabled.has(definition.key);
    const installable =
      providerRegistered &&
      platformEnabled &&
      ['AVAILABLE', 'BETA'].includes(definition.availability);
    return {
      ...definition,
      providerRegistered,
      platformEnabled,
      installable,
    };
  }

  private findForbiddenSecrets(
    value: unknown,
    path: string,
    issues: CapabilityValidationIssue[],
  ): void {
    if (Array.isArray(value)) {
      value.forEach((item, index) =>
        this.findForbiddenSecrets(item, `${path}[${index}]`, issues),
      );
      return;
    }
    if (!this.isPlainObject(value)) return;
    for (const [key, nested] of Object.entries(value)) {
      const nestedPath = `${path}.${key}`;
      const normalized = key.replace(/[-_]/g, '').toLowerCase();
      const rawSecret =
        /password|passwd|secret|token|privatekey|apikey|credential/.test(
          normalized,
        );
      const safeReference =
        normalized.endsWith('reference') || normalized.endsWith('referenceid');
      if (rawSecret && !safeReference) {
        issues.push({
          path: nestedPath,
          code: 'CAPABILITY_RAW_SECRET_FORBIDDEN',
          message:
            'Raw secrets are forbidden. Use a managed credential reference.',
        });
      }
      this.findForbiddenSecrets(nested, nestedPath, issues);
    }
  }

  private isPlainObject(value: unknown): value is Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return false;
    }
    const prototype = Object.getPrototypeOf(value) as object | null;
    return prototype === Object.prototype || prototype === null;
  }

  private availabilityRank(
    availability: CapabilityDefinition['availability'],
  ): number {
    return {
      CORE: 0,
      AVAILABLE: 1,
      BETA: 2,
      PLANNED: 3,
      RETIRED: 4,
    }[availability];
  }
}
