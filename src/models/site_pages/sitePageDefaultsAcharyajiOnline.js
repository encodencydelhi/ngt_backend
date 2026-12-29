export const ACHARYAJI_ONLINE_PAGE_KEY = "acharyajiOnline";

const title = "AcharyaJiOnline.com";
const path = "/activities/missions/acharyaji-online";
const description =
  "Book puja, sanskar, katha and jyotish services, or register as a pandit, purohit, acharya or jyotish provider on AcharyaJiOnline.com by Namo Gange Trust.";

const dir = "/missions/acharyaji-online/";

const sections = {
  hero: {
    isActive: true,
    badge: "Namo Gange Trust · Est. 2015",
    eyebrow: "Digital Spiritual Platform",
    title: "AcharyaJiOnline.com",
    description: "Book puja, sanskar, katha and jyotish. Service charges quoted directly by providers.",
    primaryCtaLabel: "Book a Service",
    secondaryCtaLabel: "Register as a Service Provider",
    image: `${dir}hero-banner.webp`,
    imageAlt: "An Indian couple consulting a pandit and joining a puja from home",
    mobileImage: `${dir}hero-mobile.webp`,
    mobileImageAlt: "An Indian couple joining a puja consultation from home",
  },
  navigation: {
    items: [
      { label: "About", href: "#about" },
      { label: "Services", href: "#services" },
      { label: "Service Providers", href: "#providers" },
      { label: "How to Book", href: "#booking-process" },
      { label: "Service Quotations", href: "#pricing" },
      { label: "FAQs", href: "#faq" },
    ],
  },
  about: {
    isActive: true,
    eyebrow: "About AcharyaJiOnline.com",
    title: "One platform for Hindu families and religious service providers.",
    intro:
      "AcharyaJiOnline.com, an initiative of Namo Gange Trust, connects people seeking Hindu religious services with suitable pandits, purohits, acharyas, shastris, jyotish practitioners and kathavachaks. Families can request a service; providers can register, showcase their expertise and access relevant livelihood opportunities.",
    image: `${dir}about-main.webp`,
    imageAlt: "Family consulting a pandit",
    leftImage: `${dir}about-left.webp`,
    leftImageAlt: "Pandits and family members during ritual discussion",
    rightImage: `${dir}about-right.webp`,
    rightImageAlt: "Acharya offering spiritual guidance",
  },
  services: {
    isActive: true,
    eyebrow: "Explore Religious Services",
    title: "Every auspicious occasion. Every family tradition.",
    intro:
      "Explore a wide range of Hindu religious services for personal, family and community occasions. Select the service category to describe your requirements and connect with an appropriate provider.",
    items: [
      { title: "Puja & Anushthan", text: "Satyanarayan, Griha Pravesh, Lakshmi-Ganesh, Rudrabhishek, Navgraha and more.", image: `${dir}service-puja-portrait.webp`, imageAlt: "Family and priest gathered for Satyanarayan puja" },
      { title: "Havan & Yagya", text: "Household havan, shanti anushthan, special occasion yajna and Vedic chanting.", image: `${dir}service-havan-portrait.webp`, imageAlt: "Family performing havan with a Vedic priest" },
      { title: "Sanskar & Life Ceremonies", text: "Namkaran, Annaprashan, Mundan, Upanayan and marriage ceremonies.", image: `${dir}service-sanskar-portrait.webp`, imageAlt: "Priest blessing a family ceremony" },
      { title: "Katha & Pravachan", text: "Shrimad Bhagwat Katha, Ram Katha, Shiv Puran, Gita discourse and satsang.", image: `${dir}service-katha-portrait.webp`, imageAlt: "Kathavachak speaking from a decorated dais" },
      { title: "Jyotish & Kundli", text: "Kundli consultation, kundli milan, muhurat, panchang and tradition-based guidance.", image: `${dir}service-jyotish-portrait.webp`, imageAlt: "Jyotish practitioner discussing a kundli with a client" },
      { title: "Pitra Karya & Shraddha", text: "Shraddha, tarpan, pind daan, annual rituals and other family obligations.", image: `${dir}service-pitra-portrait.webp`, imageAlt: "Priest performing traditional ancestral ritual" },
      { title: "Antyeshti & Antim Sanskar", text: "Religious rites and ritual guidance according to family customs; provider availability applies.", image: `${dir}service-antyeshti-portrait.webp`, imageAlt: "Priest guiding family prayer and rites" },
      { title: "Other Religious Services", text: "Temple or community puja, festival rituals, deity worship and custom religious requirements.", image: `${dir}service-other-portrait.webp`, imageAlt: "Families attending a temple festival puja" },
    ],
  },
  pujaServices: {
    isActive: true,
    eyebrow: "Puja, Path, Havan & Anushthan",
    title: "Arrange the right pandit for your puja.",
    intro:
      "From daily worship to special religious occasions, share the purpose of your puja, preferred tradition, date and location. The provider will explain the ritual, required samagri, duration and quotation directly.",
    items: [
      { title: "Household & Auspicious Puja", text: "Satyanarayan Katha, Griha Pravesh, Vastu Puja and new beginnings.", image: `${dir}puja-household.webp`, imageAlt: "Household auspicious puja ceremony" },
      { title: "Deity & Festival Worship", text: "Lakshmi-Ganesh Puja, Shiv Puja, Durga Puja and festival-specific rituals.", image: `${dir}puja-deity.webp`, imageAlt: "Deity and festival worship" },
      { title: "Havan, Yagya & Shanti", text: "Vedic havan, Navgraha Shanti, special anushthan and mantra path.", image: `${dir}puja-havan.webp`, imageAlt: "Vedic havan and yagya" },
      { title: "Path & Devotional Rituals", text: "Sundarkand Path, Hanuman Chalisa Path, Akhand Ramayan and devotional readings.", image: `${dir}puja-path.webp`, imageAlt: "Devotional path and ritual reading" },
    ],
  },
  sanskar: {
    isActive: true,
    eyebrow: "Hindu Sanskar & Family Ceremonies",
    title: "Honour every important milestone of life.",
    intro:
      "Connect with suitable purohits and karmakandi pandits for family sanskars, marriage rituals and other traditional ceremonies. Requirements differ by family, region and tradition; providers advise on ritual arrangements.",
    items: [
      { title: "Birth & Early Life Sanskar", text: "Jatakarma, Namkaran, Nishkraman and Annaprashan.", image: `${dir}sanskar-birth.webp`, imageAlt: "Family sanskar and blessing ceremony" },
      { title: "Mundan & Vidyarambh", text: "Chudakarana (Mundan), Karnavedha, Vidyarambh and related rituals.", image: `${dir}sanskar-mundan.webp`, imageAlt: "Childhood sanskar ceremony" },
      { title: "Upanayan & Other Sanskar", text: "Upanayan, Vedarambh, Samavartan and other traditionally observed sanskars.", image: `${dir}sanskar-upanayan.webp`, imageAlt: "Sacred thread and traditional sanskar" },
      { title: "Vivah & Family Celebrations", text: "Vivah sanskar, engagement-related puja and post-wedding traditional rites.", image: `${dir}sanskar-vivah.webp`, imageAlt: "Family wedding and celebration rituals" },
    ],
  },
  katha: {
    isActive: true,
    eyebrow: "Katha, Satsang & Religious Discourse",
    title: "Bring devotional wisdom to your home or community.",
    intro:
      "Arrange kathavachaks, acharyas, shastris and devotional performers for religious programmes. Discuss theme, duration, language, venue, group size and other arrangements directly with the provider.",
    items: [
      { title: "Shrimad Bhagwat Katha", text: "Request a suitable Kathavachak for Bhagwat Saptah or other formats.", image: `${dir}katha-bhagwat.webp`, imageAlt: "Bhagwat Katha discourse" },
      { title: "Ram Katha & Shiv Puran", text: "Explore Ram Katha, Shiv Puran Katha and other devotional discourses.", image: `${dir}katha-ram.webp`, imageAlt: "Devotional katha and discourse" },
      { title: "Path, Gita & Pravachan", text: "Sundarkand, Akhand Ramayan, Bhagavad Gita discourse and spiritual talks.", image: `${dir}katha-gita.webp`, imageAlt: "Shastri discussing a religious text" },
      { title: "Bhajan, Kirtan & Satsang", text: "Request devotional musicians, kirtan groups or satsang facilitators.", image: `${dir}katha-bhajan.webp`, imageAlt: "Devotional music and satsang" },
    ],
  },
  jyotish: {
    isActive: true,
    eyebrow: "Jyotish, Kundli & Muhurat",
    title: "Connect with knowledgeable Jyotish practitioners.",
    intro:
      "Seek tradition-based consultation for kundli, marriage compatibility, muhurat or panchang. Astrology is a belief-based practice; interpretations are not scientifically established predictions, and no outcomes are guaranteed.",
    items: [
      { title: "Janam Kundli", text: "Discuss birth-chart preparation or traditional interpretation.", image: `${dir}jyotish-kundli.webp`, imageAlt: "Jyotish consultation" },
      { title: "Kundli Milan", text: "Explore traditional horoscope matching for marriage discussions.", image: `${dir}jyotish-milan.webp`, imageAlt: "Horoscope matching consultation" },
      { title: "Muhurat & Panchang", text: "Request a traditional suggested time for a puja, wedding or other religious occasion.", image: `${dir}jyotish-muhurat.webp`, imageAlt: "Panchang and muhurat study" },
      { title: "Jyotish & Vastu Consultation", text: "Discuss tradition-based astrological or Vastu topics with a suitable practitioner.", image: `${dir}jyotish-vastu.webp`, imageAlt: "Practitioner providing Jyotish guidance" },
    ],
  },
  rites: {
    isActive: true,
    eyebrow: "Pitra Karya, Shraddha & Antim Sanskar",
    title: "Respectful guidance for important family obligations.",
    intro:
      "Connect with a qualified religious service provider for Hindu ancestral and end-of-life rites. The platform facilitates religious-service enquiries, not emergency response, transportation or cremation arrangements. Ritual guidance is based on family tradition and local requirements.",
    image: `${dir}rites-main.webp`,
    imageAlt: "Ancestral rite ritual offerings",
    leftImage: `${dir}rites-left.webp`,
    leftImageAlt: "Traditional prayer and offerings",
    rightImage: `${dir}rites-right.webp`,
    rightImageAlt: "Scripture and diya ritual",
  },
  providers: {
    isActive: true,
    eyebrow: "Service Provider Categories",
    title: "A platform for every religious knowledge tradition.",
    intro:
      "We welcome trained and experienced Hindu religious service providers across regional traditions and languages. Register your category, expertise, experience and preferred service locations for review.",
    items: [
      { title: "Pandit / Purohit", text: "Household puja, family rituals, festival worship and sanskars.", image: `${dir}provider-pandit.webp`, imageAlt: "Pandit and purohit portrait" },
      { title: "Karmakandi / Vedic Priest", text: "Vedic karma, havan, yajna, shanti and traditional anushthan.", image: `${dir}provider-karmakandi.webp`, imageAlt: "Karmakandi Vedic priest" },
      { title: "Acharya / Shastri", text: "Scriptural teaching, ritual guidance, philosophy and spiritual discourse.", image: `${dir}provider-acharya.webp`, imageAlt: "Acharya and shastri" },
      { title: "Jyotishi / Astrologer", text: "Traditional kundli, muhurat, panchang and belief-based consultation.", image: `${dir}provider-jyotishi.webp`, imageAlt: "Jyotish practitioner" },
      { title: "Kathavachak / Bhagwat Acharya", text: "Bhagwat, Ram Katha, Shiv Puran and other religious narratives.", image: `${dir}provider-kathavachak.webp`, imageAlt: "Kathavachak discourse" },
      { title: "Sanskrit Vidwan / Vedic Scholar", text: "Scripture study, Sanskrit teaching, chanting and ritual knowledge.", image: `${dir}provider-vidwan.webp`, imageAlt: "Vedic scholar with scripture" },
      { title: "Bhajan / Kirtan Group", text: "Devotional performances, satsang and group programmes.", image: `${dir}provider-bhajan.webp`, imageAlt: "Bhajan and kirtan programme" },
      { title: "Other Religious Specialists", text: "Mandir priests, regional ritual experts, Vastu practitioners and tradition specialists.", image: `${dir}provider-other.webp`, imageAlt: "Religious specialist" },
    ],
  },
  bookingProcess: {
    isActive: true,
    eyebrow: "How Service Booking Works",
    title: "Book your religious service in four simple steps.",
    intro:
      "Submit a booking request on AcharyaJiOnline.com. Our team can help connect you with a suitable provider, who will discuss the complete service directly. A booking is confirmed only when both parties agree on the arrangements.",
    image: `${dir}booking-main.webp`,
    imageAlt: "Family consulting a pandit",
    leftImage: `${dir}booking-left.webp`,
    leftImageAlt: "Religious service booking discussion",
    rightImage: `${dir}booking-right.webp`,
    rightImageAlt: "Puja arrangement discussion",
  },
  vendorRegistration: {
    isActive: true,
    eyebrow: "For Pandits, Purohits, Acharyas & Other Providers",
    title: "Join the network. Share your knowledge. Grow your work.",
    intro:
      "Religious service professionals can apply to join AcharyaJiOnline.com. Submit your profile, service categories, qualifications, experience, languages and coverage. Onboarding and service introductions are subject to profile review and availability.",
    image: `${dir}vendor-main.webp`,
    imageAlt: "Religious service provider profile",
    leftImage: `${dir}vendor-left.webp`,
    leftImageAlt: "Religious practitioners gathering",
    rightImage: `${dir}vendor-right.webp`,
    rightImageAlt: "Shastri discussing traditional texts",
  },
  pricing: {
    isActive: true,
    eyebrow: "Service Quotations & Arrangements",
    title: "Clear service quotations. Direct arrangements.",
    intro:
      "AcharyaJiOnline.com does not impose a common tariff for religious services. Each service provider communicates their own quotation to the customer, who can clarify inclusions and arrangements before confirming the service.",
    items: [
      { title: "Personalised Requirements", text: "Share the service category, tradition, date, location and other family preferences.", image: `${dir}pricing-req.webp`, imageAlt: "Discussing personalised requirements" },
      { title: "Direct Service Quote", text: "The selected provider tells the customer the service charge or dakshina directly.", image: `${dir}pricing-quote.webp`, imageAlt: "Provider discussing direct quotation" },
      { title: "Materials & Travel", text: "Clarify whether samagri, travel, accommodation or other arrangements are included.", image: `${dir}pricing-travel.webp`, imageAlt: "Puja samagri and ritual preparation" },
      { title: "Payment & Confirmation", text: "Agree on service payment terms directly with the provider after discussing all requirements.", image: `${dir}pricing-payment.webp`, imageAlt: "Direct confirmation with practitioner" },
    ],
  },
  livelihood: {
    isActive: true,
    eyebrow: "Religious Professionals & Livelihoods",
    title: "Respect religious knowledge. Create livelihood opportunities.",
    intro:
      "AcharyaJiOnline.com seeks to support pandits, purohits, shastris, acharyas, astrologers and other religious specialists with greater visibility and meaningful work opportunities. Registration is not a promise of income, minimum bookings or employment.",
    items: [
      { title: "Wider Service Reach", text: "Make your expertise discoverable to families beyond your immediate network.", image: `${dir}livelihood-reach.webp`, imageAlt: "Group of religious service providers" },
      { title: "Respect for Tradition", text: "Highlight specialised ritual knowledge, regional customs and languages.", image: `${dir}livelihood-tradition.webp`, imageAlt: "Respecting traditional knowledge" },
      { title: "Professional Independence", text: "Communicate your own rates, availability and service requirements directly.", image: `${dir}livelihood-indep.webp`, imageAlt: "Independent practitioner" },
      { title: "Employment & Opportunity", text: "Help skilled practitioners connect with genuine requests and earn through their work.", image: `${dir}livelihood-opp.webp`, imageAlt: "Practitioner serving community" },
    ],
  },
  trust: {
    isActive: true,
    eyebrow: "Quality, Trust & Responsible Connections",
    title: "A respectful connection begins with clear information.",
    intro:
      "We aim to facilitate appropriate introductions based on service category, location, religious tradition, language and availability. Customers should discuss qualifications, references and service details directly; providers should communicate transparently.",
    items: [
      { title: "Provider Profile Review", text: "Review submitted profiles and relevant credentials before listing or matching.", image: `${dir}trust-review.webp`, imageAlt: "Provider profile review" },
      { title: "Custom & Regional Fit", text: "Share your preferred sampradaya, language and family traditions.", image: `${dir}trust-fit.webp`, imageAlt: "Regional tradition fit" },
      { title: "Privacy & Consent", text: "Share only information needed for booking; request sensitive birth details privately when necessary.", image: `${dir}trust-privacy.webp`, imageAlt: "Private consultation" },
      { title: "Clear Quotation & Terms", text: "Confirm scope, materials, travel, availability and terms directly with the provider.", image: `${dir}trust-terms.webp`, imageAlt: "Clear terms discussion" },
    ],
  },
  prepare: {
    isActive: true,
    eyebrow: "Before You Book",
    title: "Tell us what matters to your family.",
    intro:
      "To help connect you with a suitable religious service provider, share the occasion, date, city, preferred language, venue type and family custom. Online consultations and in-person services are subject to provider capability and availability.",
    image: `${dir}prepare-main.webp`,
    imageAlt: "Family puja preparation",
    leftImage: `${dir}prepare-left.webp`,
    leftImageAlt: "Ritual samagri preparation",
    rightImage: `${dir}prepare-right.webp`,
    rightImageAlt: "Consulting a pandit before booking",
  },
  gallery: {
    isActive: true,
    eyebrow: "Religious Services Gallery",
    title: "Discover the richness of Hindu traditions.",
    intro:
      "Explore religious traditions, household ceremonies, spiritual programmes and religious knowledge services that families may enquire about through AcharyaJiOnline.com.",
    items: [
      {
        title: "Puja, Havan & Anushthan",
        text: "Household worship and Vedic rituals.",
        image: `${dir}gallery-puja-home.webp`,
        imageAlt: "Family offering flowers during puja at home",
        leftImage: `${dir}gallery-havan-priest.webp`,
        leftImageAlt: "Vedic priest preparing offerings at havan",
        rightImage: `${dir}gallery-rudrabhishek-temple.webp`,
        rightImageAlt: "Priest performing Rudrabhishek",
      },
      {
        title: "Sanskar & Family Ceremonies",
        text: "Life milestones and traditional celebrations.",
        image: `${dir}gallery-sanskar-family.webp`,
        imageAlt: "Family celebrating traditional sanskar",
        leftImage: `${dir}gallery-mundan-ceremony.webp`,
        leftImageAlt: "Family observing traditional ceremony",
        rightImage: `${dir}gallery-upanayan-ceremony.webp`,
        rightImageAlt: "Priest guiding sacred ceremony",
      },
      {
        title: "Katha, Satsang & Pravachan",
        text: "Devotional wisdom and community learning.",
        image: `${dir}gallery-bhagwat-sabha.webp`,
        imageAlt: "Kathavachak speaking to a seated community audience",
        leftImage: `${dir}gallery-bhajan-home.webp`,
        leftImageAlt: "Devotional bhajan and satsang",
        rightImage: `${dir}gallery-scripture-study.webp`,
        rightImageAlt: "Sanskrit scholar teaching from a scripture",
      },
      {
        title: "Jyotish & Spiritual Knowledge",
        text: "Kundli, muhurat and traditional study.",
        image: `${dir}gallery-jyotish-consult.webp`,
        imageAlt: "Jyotish practitioner discussing a kundli",
        leftImage: `${dir}gallery-panchang-study.webp`,
        leftImageAlt: "Scholar studying a traditional Hindu panchang",
        rightImage: `${dir}gallery-online-guidance.webp`,
        rightImageAlt: "Spiritual practitioner offering guidance",
      },
    ],
  },
  faqs: {
    items: [
      { title: "What is AcharyaJiOnline.com?", text: "It is a Namo Gange Trust initiative designed to connect Hindu families with religious service providers and create work opportunities for religious professionals." },
      { title: "What services can I book?", text: "Request puja, havan, path, sanskar, wedding rites, katha, satsang, kundli, muhurat, shraddha, tarpan, pind daan, antyeshti-related religious rites and other religious services." },
      { title: "How do I book a pandit or other provider?", text: "Choose a service, provide the date and location, and submit a booking request. The team facilitates a suitable connection subject to availability." },
      { title: "Who sets the service price?", text: "The provider tells the customer the quotation or dakshina directly. Discuss materials, travel and other expenses before agreeing; the platform has no common service tariff." },
      { title: "How can I register as a service provider?", text: "Use Register as a Service Provider to complete your profile and view the registration requirements. Our team reviews applications and guides the next steps." },
      { title: "Who can register as a service provider?", text: "Pandits, purohits, karmakandi priests, shastris, acharyas, Vedic scholars, Jyotish practitioners, Kathavachaks, bhajan/kirtan groups and other qualified religious specialists may apply." },
      { title: "Does registration guarantee work?", text: "No. Registration creates an opportunity to receive relevant enquiries, not guaranteed income, employment or minimum bookings." },
      { title: "Can I choose my language or family tradition?", text: "Yes. Share your preferred language, regional custom or sampradaya. Confirm the provider’s experience with your tradition before booking." },
      { title: "Can I book online or in another city?", text: "Share your service location and preference. Online or in-person arrangements depend on provider capability and availability." },
      { title: "Is the service confirmed when I submit a request?", text: "No. Submission is a booking request. A service is confirmed when the customer and provider agree on the scope, date, quotation and terms." },
      { title: "How do I pay for the actual service?", text: "Discuss service charges, payment method and terms directly with the provider. Confirm arrangements before proceeding with the service." },
      { title: "Does astrology guarantee results?", text: "No. Astrology is a belief-based tradition, not a scientifically established prediction method. It is not a substitute for medical, legal, financial or other professional advice." },
    ],
    isActive: true,
    eyebrow: "Frequently Asked Questions",
    title: "Your questions, answered.",
    intro: "Understand service booking, provider registration, quotations, payment and platform responsibilities.",
    image: `${dir}faq-main.webp`,
    imageAlt: "Family consulting a pandit",
    secondImage: `${dir}faq-second.webp`,
    secondImageAlt: "Spiritual practitioner offering guidance",
    items: [
      { title: "What is AcharyaJiOnline.com?", text: "It is a Namo Gange Trust initiative designed to connect Hindu families with religious service providers and create work opportunities for religious professionals." },
      { title: "What services can I book?", text: "Request puja, havan, path, sanskar, wedding rites, katha, satsang, kundli, muhurat, shraddha, tarpan, pind daan, antyeshti-related religious rites and other religious services." },
      { title: "How do I book a pandit or other provider?", text: "Choose a service, provide the date and location, and submit a booking request. The team facilitates a suitable connection subject to availability." },
      { title: "Who sets the service price?", text: "The provider tells the customer the quotation or dakshina directly. Discuss materials, travel and other expenses before agreeing; the platform has no common service tariff." },
      { title: "How can I register as a service provider?", text: "Use Register as a Service Provider to complete your profile and view the registration requirements. Our team reviews applications and guides the next steps." },
      { title: "Who can register as a service provider?", text: "Pandits, purohits, karmakandi priests, shastris, acharyas, Vedic scholars, Jyotish practitioners, Kathavachaks, bhajan/kirtan groups and other qualified religious specialists may apply." },
      { title: "Does registration guarantee work?", text: "No. Registration creates an opportunity to receive relevant enquiries, not guaranteed income, employment or minimum bookings." },
      { title: "Can I choose my language or family tradition?", text: "Yes. Share your preferred language, regional custom or sampradaya. Confirm the provider’s experience with your tradition before booking." },
      { title: "Can I book online or in another city?", text: "Share your service location and preference. Online or in-person arrangements depend on provider capability and availability." },
      { title: "Is the service confirmed when I submit a request?", text: "No. Submission is a booking request. A service is confirmed when the customer and provider agree on the scope, date, quotation and terms." },
      { title: "How do I pay for the actual service?", text: "Discuss service charges, payment method and terms directly with the provider. Confirm arrangements before proceeding with the service." },
      { title: "Does astrology guarantee results?", text: "No. Astrology is a belief-based tradition, not a scientifically established prediction method. It is not a substitute for medical, legal, financial or other professional advice." },
    ],
  },
  donation: {
    isActive: true,
    eyebrow: "Support this Initiative",
    title: "Help sustain India’s spiritual heritage.",
    intro:
      "Your voluntary contribution can support Namo Gange Trust’s efforts to connect families with religious professionals, preserve traditional knowledge and strengthen access to spiritual learning. Donations are separate from service charges and provider registration.",
    items: [
      { title: "Preserve Sacred Knowledge", text: "Support efforts to keep Vedic learning, rituals and traditional practices accessible to future generations.", image: `${dir}donation-knowledge.webp`, imageAlt: "Shastri discussing a religious text" },
      { title: "Empower Religious Professionals", text: "Help strengthen opportunities for pandits, purohits, acharyas and other religious practitioners.", image: `${dir}donation-empower.webp`, imageAlt: "Group of religious service providers" },
      { title: "Enable Digital Access", text: "Support efforts to connect families with appropriate religious services and guidance.", image: `${dir}donation-digital.webp`, imageAlt: "Religious service provider" },
      { title: "Promote Cultural Learning", text: "Encourage spiritual education, katha, satsang and community learning initiatives.", image: `${dir}donation-culture.webp`, imageAlt: "Bhagwat Katha discourse" },
    ],
  },
  join: {
    isActive: true,
    eyebrow: "Book a Service or Join as a Provider",
    title: "One connection. A world of religious traditions.",
    intro:
      "Whether your Hindu family needs a pandit, purohit, acharya, astrologer or kathavachak—or you are a religious service professional seeking more opportunities—AcharyaJiOnline.com brings both sides together.",
    image: `${dir}join-main.webp`,
    imageAlt: "Family consulting a pandit",
    leftImage: `${dir}join-left.webp`,
    leftImageAlt: "Bhagwat Katha discourse",
    rightImage: `${dir}join-right.webp`,
    rightImageAlt: "Satyanarayan worship at home",
  },
};

const isImageKey = (key) => /^(?:image|\w+Image)$/.test(key);
const isAltKey = (key) => /^(?:imageAlt|\w+ImageAlt)$/.test(key);

function field(key) {
  if (isImageKey(key)) return { key, required: true };
  const max = key === "intro" || key === "description" || key === "text" ? 900 : 250;
  return { key, max, required: !isAltKey(key) };
}

export const ACHARYAJI_ONLINE_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: `${title} | Namo Gange Trust`,
    metaDescription: description,
    h1Tag: title,
    breadcrumbName: title,
    ogTitle: `${title} | Namo Gange Trust`,
    ogDescription: description,
    ogImage: sections.hero.image,
    robotsIndex: true,
    robotsFollow: true,
  },
  definition: {
    key: ACHARYAJI_ONLINE_PAGE_KEY,
    title,
    path,
    sections: Object.entries(sections).map(([key, section], index) => ({
      key,
      name: `${String(index + 1).padStart(2, "0")}. ${key === "hero" ? title : section.eyebrow ?? title}`,
      fields: Object.keys(section)
        .filter((fieldKey) => fieldKey !== "items" && fieldKey !== "isActive")
        .map(field),
      items: section.items
        ? {
            label: key === "faqs" ? "Questions" : "Cards",
            addLabel: "Add card",
            canAdd: key === "faqs",
            min: key === "faqs" ? 1 : section.items.length,
            max: key === "faqs" ? 30 : section.items.length,
            uniqueField: key === "navigation" ? "label" : "title",
            fields: Object.keys(section.items[0]).map(field),
          }
        : null,
    })),
  },
};
