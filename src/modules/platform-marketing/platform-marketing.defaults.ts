export const DEFAULT_PLATFORM_MARKETING_CONTENT = {
  az: {
    meta: {
      title: 'SmartWeb — kod yazmadan ağıllı sistemlər qurun',
      description:
        'Dashboard, landing səhifəsi, məlumat modeli, rollar və avtomatlaşdırmaları kod yazmadan vahid platformada qurun.',
    },
    brand: { name: 'SmartWeb', tagline: 'Visual System Studio' },
    announcement: 'AI Builder ilə layihənizi daha sürətli qurun',
    navigation: [
      { label: 'İmkanlar', href: '#features' },
      { label: 'İnteqrasiyalar', href: '#integrations' },
      { label: 'Planlar', href: '#pricing' },
      { label: 'Suallar', href: '#faq' },
    ],
    auth: { loginLabel: 'Daxil ol', registerLabel: 'Pulsuz başla' },
    hero: {
      title: 'İdeyanızı işlək sistemə çevirin',
      accent: 'kod yazmadan',
      description:
        'Dashboard, landing səhifəsi, əlaqəli məlumat cədvəlləri, rollar və biznes proseslərini bir vizual studiyada qurun.',
      primaryLabel: 'Pulsuz başlayın — kart tələb olunmur',
      secondaryLabel: 'Necə işlədiyini görün',
      trustLabel: 'Yeni nəsil məhsullar quran komandalar üçün',
      trustItems: [
        'Startaplar',
        'Agentliklər',
        'Klinikalar',
        'Təhsil',
        'Daşınmaz əmlak',
        'SaaS',
      ],
    },
    dashboard: {
      title: 'SmartWeb Studio',
      subtitle: 'smartweb.az/studio',
      menu: [
        'İcmal',
        'Məlumat modeli',
        'Səhifələr',
        'İstifadəçilər',
        'Avtomatlaşdırmalar',
      ],
      metrics: [
        { value: '24.8K', label: 'Canlı sorğu', delta: '+18.4%' },
        { value: '98.2%', label: 'Uğurlu əməliyyat', delta: '+3.1%' },
        { value: '1.4s', label: 'Orta cavab', delta: '-0.3s' },
        { value: '₼18.2K', label: 'Qənaət', delta: '+31%' },
      ],
      activityTitle: 'Layihə aktivliyi · Son 7 gün',
      assistantTitle: 'Canlı AI köməkçisi',
      assistantPrompt: 'Bu gün layihəmdə nə dəyişib?',
      assistantAnswer:
        '12 səhifə, 8 cədvəl və 4 avtomatlaşdırma aktivdir.',
    },
    proof: {
      metrics: [
        { value: '4.9/5', label: 'İstifadəçi rəyi' },
        { value: '50K+', label: 'Aktiv istifadəçi' },
        { value: '200M+', label: 'İcra olunan proses' },
        { value: '99.9%', label: 'Platforma əlçatanlığı' },
      ],
      eyebrow: 'Problem',
      title: 'İş prosesiniz parçalanıb',
      description:
        'Komandalar avtomatlaşdırıla bilən təkrarlanan işlərə minlərlə saat sərf edir.',
      items: [
        {
          icon: 'clock',
          title: 'Əl ilə görülən təkrarlı işlər',
          description:
            'Cədvəllər, formalar və eyni məlumatın fərqli alətlərə köçürülməsi komandanın vaxtını alır.',
        },
        {
          icon: 'wallet',
          title: 'Artan inkişaf xərcləri',
          description:
            'Hər yeni daxili panel üçün sıfırdan kod, ayrıca komanda və uzun test dövrü tələb olunur.',
        },
        {
          icon: 'unplug',
          title: 'Bir-birindən ayrı alətlər',
          description:
            'Məlumat, giriş və icazələr ayrı sistemlərdə qaldıqda proseslər qırılır və nəzarət çətinləşir.',
        },
      ],
    },
    features: {
      eyebrow: 'İmkanlar',
      title: 'Miqyaslana bilən sistem üçün lazım olan hər şey',
      description:
        'İdeyanı məlumat modelindən yayıma qədər eyni platformada idarə edin.',
      items: [
        {
          icon: 'layout',
          title: 'Vizual dashboard builder',
          description:
            'Panel, səhifə, cədvəl və formaları komponentlərlə qurun.',
          badge: 'Drag & drop',
        },
        {
          icon: 'workflow',
          title: 'Məlumat modeli və əlaqələr',
          description:
            'Cədvəllər arasında one-to-one və one-to-many əlaqələri vizual qurun.',
          badge: 'SQL export',
        },
        {
          icon: 'chart',
          title: 'Canlı analitika',
          description:
            'Real məlumatlara bağlı KPI, chart və hesabatları göstərin.',
          badge: 'Real-time',
        },
        {
          icon: 'bot',
          title: 'AI ilə sistem qurucusu',
          description:
            'Suallara cavab verin, AI sizin üçün ilkin sistemi və demo datanı hazırlasın.',
          badge: 'AI assisted',
        },
        {
          icon: 'users',
          title: 'Rol və icazələr',
          description:
            'Hər panel və səhifəni auditoriya roluna görə qoruyun.',
          badge: 'RBAC',
        },
        {
          icon: 'code',
          title: 'API və inteqrasiyalar',
          description:
            'REST API, webhook və hazır funksiyalarla sistemi genişləndirin.',
          badge: 'API-first',
        },
      ],
    },
    steps: {
      eyebrow: 'Necə işləyir',
      title: '3 sadə addımda işə başlayın',
      items: [
        {
          title: 'İş sahəsini yaradın',
          description: 'Təkpanel və ya çoxpanel strukturunu seçin.',
        },
        {
          title: 'Sistemi vizual qurun',
          description:
            'Məlumat modelini, səhifələri, rolları və dizaynı hazırlayın.',
        },
        {
          title: 'Önizləyin və yayımlayın',
          description:
            'Subdomain və ya öz domeninizdə sistemi canlıya çıxarın.',
        },
      ],
    },
    integrations: {
      eyebrow: 'İnteqrasiyalar',
      title: 'İşlətdiyiniz alətlərlə birlikdə işləyir',
      description:
        'Ödəniş, e-poçt, OAuth, AI və canlı kommunikasiya funksiyalarını Root mərkəzindən qoşun.',
      items: [
        'OpenAI',
        'Google',
        'SMTP',
        'Stripe',
        'Webhooks',
        'PostgreSQL',
        'Cloudflare',
        'REST API',
      ],
    },
    pricing: {
      eyebrow: 'Planlar',
      title: 'Sadə və şəffaf qiymətlər',
      description:
        'Pulsuz başlayın, layihəniz böyüdükcə planınızı artırın.',
      monthlyLabel: 'Aylıq',
      yearlyLabel: 'İllik',
      plans: [
        {
          name: 'Free',
          monthly: '₼0',
          yearly: '₼0',
          description: 'İlk ideyanızı yoxlamaq üçün.',
          featured: false,
          cta: 'Pulsuz başla',
          features: [
            '1 workspace',
            '1 dashboard paneli',
            '1 landing',
            'SmartWeb subdomain',
          ],
        },
        {
          name: 'Pro',
          monthly: '₼29',
          yearly: '₼290',
          description: 'Canlı və çoxpanelli layihələr üçün.',
          featured: true,
          cta: 'Pro seç',
          features: [
            '10 workspace',
            '20 dashboard paneli',
            'Xüsusi domen',
            'AI Builder və inteqrasiyalar',
          ],
        },
        {
          name: 'Business',
          monthly: 'Xüsusi',
          yearly: 'Xüsusi',
          description: 'Komanda və böyük həcm üçün.',
          featured: false,
          cta: 'Bizimlə danışın',
          features: [
            'Limitsiz auditoriya',
            'Prioritet dəstək',
            'Geniş audit',
            'Xüsusi onboarding',
          ],
        },
      ],
    },
    testimonials: {
      eyebrow: 'İstifadəçilər',
      title: 'Məhsul quran komandaların seçimi',
      items: [
        {
          quote:
            'İdarəetmə panelimizi həftələrlə deyil, bir neçə gündə hazırladıq.',
          name: 'Aylin Məmmədova',
          role: 'Məhsul rəhbəri',
        },
        {
          quote:
            'Məlumat modeli və rolların eyni studiyada olması işimizi xeyli sadələşdirdi.',
          name: 'Murad Əliyev',
          role: 'Texniki direktor',
        },
        {
          quote:
            'Müştəriyə önizləmə göstərib eyni gün dəyişiklik edə bilirik.',
          name: 'Nigar Həsənli',
          role: 'Agentlik təsisçisi',
        },
      ],
    },
    faq: {
      eyebrow: 'FAQ',
      title: 'Ən çox verilən suallar',
      items: [
        {
          question: 'SmartWeb ilə kod bilmədən sistem qura bilərəm?',
          answer:
            'Bəli. Vizual builder cədvəl, əlaqə, səhifə, panel və landing yaratmağa imkan verir.',
        },
        {
          question: 'Sistemimin öz login və qeydiyyatı olacaq?',
          answer:
            'Bəli. Hər yaradılan tətbiqin istifadəçiləri, sessiyaları, rolları və icazələri ayrıca idarə olunur.',
        },
        {
          question: 'Öz domenimi qoşa bilərəm?',
          answer:
            'Bəli. Plan imkan verdikdə domeninizi əlavə edib DNS təsdiqindən sonra canlı sayta yönləndirə bilərsiniz.',
        },
        {
          question: 'Pulsuz plan nələri əhatə edir?',
          answer:
            'Bir workspace, bir dashboard paneli və bir landing səhifəsi ilə təqdimatlıq sistem qura bilərsiniz.',
        },
      ],
    },
    cta: {
      title: 'İdeyanızı bu gün işlək sistemə çevirin',
      description:
        'Kart tələb olunmur. İlk workspace və landing pulsuzdur.',
      primaryLabel: 'Pulsuz hesab yaradın',
      secondaryLabel: 'Daxil olun',
    },
    footer: {
      description:
        'Kod yazmadan dashboard, landing və biznes sistemləri qurmaq üçün vizual platforma.',
      newsletterPlaceholder: 'email@company.com',
      newsletterLabel: 'Yeniliklərə qoşul',
      columns: [
        {
          title: 'Məhsul',
          links: ['İmkanlar', 'İnteqrasiyalar', 'Planlar', 'Yeniliklər'],
        },
        {
          title: 'Resurslar',
          links: ['Sənədlər', 'API', 'Bloq', 'Nümunələr'],
        },
        {
          title: 'Şirkət',
          links: ['Haqqımızda', 'Əlaqə', 'Məxfilik', 'Şərtlər'],
        },
      ],
      copyright: '© 2026 SmartWeb. Bütün hüquqlar qorunur.',
    },
  },
} as const;

export type PlatformMarketingLocaleContent =
  (typeof DEFAULT_PLATFORM_MARKETING_CONTENT)['az'];

export function defaultPlatformMarketingTranslations() {
  const az = JSON.parse(
    JSON.stringify(DEFAULT_PLATFORM_MARKETING_CONTENT.az),
  ) as PlatformMarketingLocaleContent;
  return { az, en: az, ru: az };
}
