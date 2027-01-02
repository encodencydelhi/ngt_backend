import mongoose from "mongoose";
import HERO_BANNERS from "../site_pages/heroBanners.json" with { type: "json" };

const yearEntrySchema = new mongoose.Schema(
  {
    year: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    items: [{ type: String, trim: true }],
    paragraph: { type: Boolean, default: false },
  },
  { _id: false }
);

const yearPairSchema = new mongoose.Schema(
  {
    range: { type: String, required: true, trim: true },
    left: { type: yearEntrySchema, required: true },
    right: { type: yearEntrySchema, required: true },
    featured: { type: Boolean, default: false },
  },
  { _id: false }
);

const metadataSchema = new mongoose.Schema(
  {
    label: { type: String, required: true, trim: true },
    value: { type: String, required: true, trim: true },
  },
  { _id: false }
);

const ctaSchema = new mongoose.Schema(
  {
    label: { type: String, required: true, trim: true },
    href: { type: String, required: true, trim: true },
  },
  { _id: false }
);

const navItemSchema = new mongoose.Schema(
  {
    label: { type: String, required: true, trim: true },
    href: { type: String, required: true, trim: true },
  },
  { _id: false }
);

const heroSchema = new mongoose.Schema(
  {
    eyebrow: { type: String, default: "ABOUT THE TRUST" },
    h1: { type: String, default: "Namo Gange Trust" },
    subtitle: { type: String, default: "From a personal journey\nto public service." },
    description: { type: String, default: "An Indian public charitable trust working with communities across five areas: women's empowerment, holistic wellness, environmental care, arts and culture, and humanitarian services." },
    metadata: {
      type: [metadataSchema], default: [
        { label: "Established", value: "2015 • India" },
        { label: "Our Work", value: "Five areas of service" },
      ]
    },
    ctas: {
      type: [ctaSchema], default: [
        { label: "Read Our Story", href: "#who-we-are" },
        { label: "Explore Our Work", href: "#what-we-do" },
      ]
    },
    backgroundImage: { type: String, default: "" },
    backgroundImageAlt: { type: String, default: "" },
    // The full-width banner; an empty bannerImage brings back backgroundImage
    bannerImage: { type: String, default: HERO_BANNERS.aboutUs.image },
    bannerMobileImage: { type: String, default: HERO_BANNERS.aboutUs.mobileImage },
    bannerImageAlt: { type: String, default: HERO_BANNERS.aboutUs.alt },
    stickySubNav: {
      type: [navItemSchema], default: [
        { label: "Who We Are", href: "#who-we-are" },
        { label: "Chairman's Message", href: "#chairmans-message" },
        { label: "Vision & Mission", href: "#vision-mission" },
        { label: "What We Do", href: "#what-we-do" },
        { label: "Our Impact", href: "#our-impact" },
        { label: "Our Journey", href: "#our-journey" },
        { label: "Leadership", href: "#leadership" },
        { label: "Moksha Sewa", href: "#moksha-sewa" },
        { label: "Work With Us", href: "#work-with-us" },
      ]
    },
  },
  { _id: false }
);

const whoWeAreSchema = new mongoose.Schema(
  {
    eyebrow: { type: String, default: "WHO WE ARE" },
    heading: { type: String, default: "Why the Trust was founded" },
    subtitle: { type: String, default: "A public charitable trust established in 2015" },
    paragraphs: {
      type: [String], default: [
        "Namo Gange Trust grew out of a personal experience. During a serious illness, Chairman Vijay Sharma drew on Yoga and Ayurveda under the guidance of Acharya Shri Jagdish Ji Maharaj. That experience inspired him to make public service a lasting commitment.",
        "The Trust's early work included a Yoga, Ayurveda & Wellness Expo in New Delhi. Later initiatives included Meri Beti Mera Abhiman for girls' rights and Aviral Ganga for community-led river care.",
        "Today, Ann Sewa delivers dry ration kits to care homes and communities affected by disasters. Moksha Sewa helps families who cannot afford last rites and arranges cremations for people whose bodies are unclaimed.",
      ]
    },
    cta: { type: ctaSchema, default: { label: "See the Trust's Milestones", href: "#our-journey" } },
    rightImage: { type: String, default: "" },
    rightImageAlt: { type: String, default: "" },
  },
  { _id: false }
);

const chairmansMessageSchema = new mongoose.Schema(
  {
    portraitImage: { type: String, default: "" },
    portraitImageAlt: { type: String, default: "" },
    chairmanName: { type: String, default: "Vijay Sharma" },
    chairmanRole: { type: String, default: "Chairman, Namo Gange Trust" },
    eyebrow: { type: String, default: "CHAIRMAN'S MESSAGE" },
    heading: { type: String, default: "No one should face hardship alone." },
    salutation: { type: String, default: "To friends and partners around the world," },
    paragraphs: {
      type: [String], default: [
        "When I faced a serious illness, I learned what it means to depend on the care of others. Ayurveda and Yoga became part of how I rebuilt my life. With the guidance of Acharya Shri Jagdish Ji Maharaj, one question helped give rise to Namo Gange Trust in 2015. <strong>How could the care I received become care for someone else?</strong>",
        "That is what we mean by <em>sewa</em>. It is a family receiving dry rations, a girl getting the chance to keep learning, or a grieving family finding someone to stand beside them. It is also our duty to care for the rivers and traditions we pass on.",
        "Wherever you call home, I invite you to put your time, knowledge or resources to work with us. Tell us what matters to your community. <strong>We will begin by listening.</strong>",
      ]
    },
    signOff: {
      small: { type: String, default: "With gratitude," },
      name: { type: String, default: "Vijay Sharma" },
    },
  },
  { _id: false }
);

const visionMissionCardSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    subtitle: { type: String, required: true, trim: true },
    desc: { type: String, required: true },
  },
  { _id: false }
);

const coreValueSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    desc: { type: String, required: true, trim: true },
  },
  { _id: false }
);

const visionMissionSchema = new mongoose.Schema(
  {
    eyebrow: { type: String, default: "WHY WE SERVE" },
    heading: { type: String, default: "The world is one family." },
    introText: { type: String, default: "<em class=\"italic text-white\">Vasudhaiva Kutumbakam</em> gives the Trust a way to judge its work. Does it help people participate, protect what they share, or reach help they could not otherwise access?" },
    cards: {
      type: [visionMissionCardSchema], default: [
        {
          title: "Our Vision",
          subtitle: "Communities where everyone can live with dignity.",
          desc: "A girl's chances of learning should not depend on where she is born. A family's ability to arrange a dignified farewell should not depend on what it can afford. We want future generations to inherit a healthier environment and cultural traditions they can still practise.",
        },
        {
          title: "Our Mission",
          subtitle: "Bring practical service to the people who need it.",
          desc: "We organise practical support where people need it now, such as dry ration assistance, and create ways to take part over time, such as school outreach, wellness education, river awareness and arts programmes.",
        },
      ]
    },
    coreValues: {
      type: [coreValueSchema], default: [
        { title: "Dignity", desc: "Respect people and their circumstances." },
        { title: "Participation", desc: "Make space for communities to help shape the work." },
        { title: "Accountability", desc: "Be clear about what we can do and how we work." },
      ]
    },
  },
  { _id: false }
);

const pillarSchema = new mongoose.Schema(
  {
    label: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    desc: { type: String, required: true },
    keyProgrammes: { type: [String], default: [] },
    linkLabel: { type: String, required: true, trim: true },
    linkHref: { type: String, required: true, trim: true },
    image: { type: String, default: "" },
    imageAlt: { type: String, default: "" },
  },
  { _id: false }
);

const whatWeDoHeaderSchema = new mongoose.Schema(
  {
    eyebrow: { type: String, default: "WHAT WE DO" },
    title: { type: String, default: "Five pillars of service" },
    desc: { type: String, default: "Explore the programmes through which we support communities, care for nature and share India's traditions." },
  },
  { _id: false }
);

const whatWeDoSchema = new mongoose.Schema(
  {
    header: { type: whatWeDoHeaderSchema, default: {} },
    footerNote: { type: String, default: "ry" },
    pillars: {
      type: [pillarSchema], default: [
        {
          label: "PILLAR 01",
          title: "Humanitarian Services",
          desc: "We provide dry ration kits to care institutions and disaster-hit communities, and last-rites assistance to eligible families in Delhi-NCR.",
          keyProgrammes: ["Ann Sewa • Moksha Sewa"],
          linkLabel: "Explore Humanitarian Services",
          linkHref: "/initiatives",
          image: "",
        },
        {
          label: "PILLAR 02",
          title: "Women's Empowerment",
          desc: "School and college outreach opens conversations about girls' education, rights and safety through activities such as street theatre.",
          keyProgrammes: ["Meri Beti Mera Abhiman"],
          linkLabel: "Explore Women's Empowerment",
          linkHref: "/initiatives",
          image: "",
        },
        {
          label: "PILLAR 03",
          title: "Health & Holistic Wellness",
          desc: "We bring people together to learn about Yoga, Ayurveda and holistic health and give Yoga practitioners a platform to share their practice.",
          keyProgrammes: ["Arogya Sangoshthi", "The Grand Master of Yoga"],
          linkLabel: "Explore Health & Wellness",
          linkHref: "/initiatives",
          image: "",
        },
        {
          label: "PILLAR 04",
          title: "Nature & Environment",
          desc: "We raise awareness about river care and encourage communities to keep neighbourhoods and shared public spaces clean.",
          keyProgrammes: ["Aviral Ganga", "Swachh Bharat Sankalp"],
          linkLabel: "Explore Nature & Environment",
          linkHref: "/initiatives",
          image: "",
        },
        {
          label: "PILLAR 05",
          title: "Kala & Sanskriti",
          desc: "Children take part in arts programmes, and audiences discover folk and tribal traditions and the communities that keep them alive.",
          keyProgrammes: ["Bachchon Ki Rangshala", "Indian Folk & Tribal Art"],
          linkLabel: "Explore Arts & Culture",
          linkHref: "/initiatives",
          image: "",
        },
      ]
    },
  },
  { _id: false }
);

const statCardSchema = new mongoose.Schema(
  {
    label: { type: String, required: true, trim: true },
    value: { type: String, required: true, trim: true },
    suffix: { type: String, required: true, trim: true },
    description: { type: String, required: true },
  },
  { _id: false }
);

const programmeImpactSchema = new mongoose.Schema(
  {
    label: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    desc: { type: String, required: true },
    link: {
      label: { type: String, trim: true },
      href: { type: String, trim: true },
    },
  },
  { _id: false }
);

const ourImpactHeaderSchema = new mongoose.Schema(
  {
    eyebrow: { type: String, default: "OUR IMPACT" },
    title: { type: String, default: "Care that reaches people." },
    intro: { type: String, default: "A girl encouraged to stay in school. A family with food staples at home. Care closer to where people live. This is what the Trust's programmes work to make possible." },
  },
  { _id: false }
);

const ourImpactSchema = new mongoose.Schema(
  {
    header: { type: ourImpactHeaderSchema, default: {} },
    bannerImage: { type: String, default: "" },
    bannerImageAlt: { type: String, default: "" },
    reachYear: { type: Number, default: 2026 },
    reachLabel: { type: String, default: "COMMUNITY REACH & LIVELIHOODS" },
    widerImpactLabel: { type: String, default: "WIDER PROGRAMME IMPACT" },
    bottomCta: {
      title: { type: String, default: "Be part of the next step." },
      desc: { type: String, default: "Give your time to a programme or support a cause that matters to you." },
      primaryLabel: { type: String, default: "Become a volunteer" },
      primaryHref: { type: String, default: "/join" },
      secondaryLabel: { type: String, default: "Support a cause" },
      secondaryHref: { type: String, default: "/donate" },
    },
    statCards: {
      type: [statCardSchema], default: [
        { label: "MERI BETI MERA ABHIMAN", value: "1,000+", suffix: "schools reached", description: "School outreach promotes girls' education, confidence and equal opportunities." },
        { label: "ANN SEWA", value: "10,000+", suffix: "families supported", description: "Dry ration kits support families, care homes and communities affected by disasters." },
        { label: "HEALTH CAMPS & CLINICS", value: "12,000+", suffix: "people received treatment", description: "Health camps and The Yogshala clinics bring consultations and treatment closer to communities." },
        { label: "AYUSH EXPOS • MARKETS", value: "1,500", suffix: "AYUSH companies", description: "Expos helped AYUSH businesses access opportunities in Indian and international markets." },
        { label: "AYUSH EXPOS • EMPLOYMENT", value: "Thousands", suffix: "of AYUSH doctors found jobs", description: "Expos helped AYUSH doctors connect with employers and find work." },
      ]
    },
    programmeImpact: {
      type: [programmeImpactSchema], default: [
        { label: "AROGYA FILM FESTIVAL", title: "AYUSH through film", desc: "Films introduce audiences in India and abroad to AYUSH systems and wellness traditions." },
        { label: "AROGYA SANGOSHTHI", title: "AYUSH knowledge forums", desc: "Seminars bring experts and the public together to discuss AYUSH practices and share knowledge." },
        { label: "MAIN HOON MAALI", title: "Greener public spaces", desc: "In July 2019, the Trust and Ghaziabad Municipal Corporation planted fruit-bearing trees at Sunrise Industrial Park.", link: { label: "Trust bulletin • October 2019", href: "/newsUpdate" } },
        { label: "MOKSHA SEWA", title: "Dignity in the final journey", desc: "Free last-rites support for eligible families facing hardship, and assistance in authorised unclaimed cases.", link: { label: "Explore Moksha Sewa", href: "#moksha-sewa" } },
      ]
    },
  },
  { _id: false }
);

const ourJourneyHeaderSchema = new mongoose.Schema(
  {
    eyebrow: { type: String, default: "OUR JOURNEY" },
    title: { type: String, default: "How our work has grown" },
    desc: { type: String, default: "From our first wellness expo, health camps and Langar Sewa to new ventures in organic farming and funeral support." },
    period: { type: String, default: "2015–2026" },
  },
  { _id: false }
);

const ourJourneyCalloutSchema = new mongoose.Schema(
  {
    title: { type: String, default: "Every existing mission continued year after year." },
    desc: { type: String, default: "New initiatives were added alongside them. The timeline highlights what began, expanded or continued each year." },
  },
  { _id: false }
);

const ourJourneySchema = new mongoose.Schema(
  {
    header: { type: ourJourneyHeaderSchema, default: {} },
    callout: { type: ourJourneyCalloutSchema, default: {} },
    timeline: {
      type: [yearPairSchema], default: [
        {
          range: "2015–2016",
          left: { year: "2015", title: "Trust founded and public work begins", items: ["The Yogshala Expo", "Ayurveda and Yoga health camps", "Langar Sewa"] },
          right: { year: "2016", title: "Wellness and river care", items: ["Aviral Ganga", "The Yogshala Ayurveda Clinic", "Shrimad Bhagwat Katha for mental wellbeing"] },
        },
        {
          range: "2017–2018",
          left: { year: "2017", title: "Health and public awareness", items: ["Arogya Film Festival", "Swachh & Swasth Bharat Mission", "Arogya Sangoshthi seminar series", "Meri Beti Mera Abhiman"] },
          right: { year: "2018", title: "Yoga and community outreach", items: ["The Grand Master of Yoga", "Punjab Health & Wellness Expo"] },
        },
        {
          range: "2019–2020",
          left: { year: "2019", title: "Arts, learning and Ann Sewa", items: ["Acharyajionline.com", "Bachchon Ki Rangshala", "Live Painting Contest", "Ann Sewa", "ICA — Indian Contemporary Art"] },
          right: { year: "2020", title: "COVID-19 frontline service", items: ["As Corona Warriors, the Trust's clinic teams supported COVID-19 patients day and night. Ann Sewa brought food assistance to families in need."], paragraph: true },
        },
        {
          range: "2021–2022",
          left: { year: "2021", title: "Clinic support and Ann Sewa continue", items: ["Round-the-clock clinic support and Ann Sewa food relief continued for people affected by the pandemic."], paragraph: true },
          right: { year: "2022", title: "International Health & Wellness Expo", items: ["The International Health & Wellness Expo began. The Trust expanded Ann Sewa and carried forward its other missions."], paragraph: true },
        },
        {
          range: "2023–2024",
          left: { year: "2023", title: "NGT Farm and Gaushala", items: ["The Trust started NGT Farm and a Gaushala to support organic farming while continuing its other missions."], paragraph: true },
          right: { year: "2024", title: "Existing missions continue", items: ["The Trust carried forward its existing work in women's empowerment, wellness, environmental care, arts and culture, and humanitarian service."], paragraph: true },
        },
        {
          range: "2025–2026",
          left: { year: "2025", title: "Moksha Sewa planning and Bharat Organic Expo", items: ["The Trust began planning Moksha Sewa for dignified last rites. Bharat Organic Expo began as a platform for the organic sector."], paragraph: true },
          right: { year: "2026", title: "Moksha Sewa field pilot and new services", items: ["Moksha Sewa ran its field pilot in March 2026. Vaidhyashala Clinic opened, and Moksha Voyage launched as a separate funeral assistance service."], paragraph: true },
          featured: true,
        },
      ]
    },
  },
  { _id: false }
);

const leadershipProfileSchema = new mongoose.Schema(
  {
    role: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    bio: { type: String, required: true },
    image: { type: String, default: "" },
    imageAlt: { type: String, default: "" },
    link: {
      href: { type: String, required: true, trim: true },
      label: { type: String, required: true, trim: true },
    },
  },
  { _id: false }
);

const leadershipHeaderSchema = new mongoose.Schema(
  {
    eyebrow: { type: String, default: "WHO GUIDES THE TRUST" },
    title: { type: String, default: "Leadership & stewardship" },
    desc: { type: String, default: "The Trust's work draws on the Founder's spiritual guidance and the Chairman's programme leadership, with support from trustees, teams and volunteers." },
  },
  { _id: false }
);

const leadershipBottomBannerSchema = new mongoose.Schema(
  {
    eyebrow: { type: String, default: "INSTITUTIONAL ENQUIRIES" },
    title: { type: String, default: "Trust information for partners" },
    desc: { type: String, default: "For partnerships or grants, contact the Trust office to discuss programme scope, reporting needs and relevant documents." },
    ctaLabel: { type: String, default: "Contact the Trust Office" },
    ctaHref: { type: String, default: "/contact" },
  },
  { _id: false }
);

const leadershipSchema = new mongoose.Schema(
  {
    header: { type: leadershipHeaderSchema, default: {} },
    profiles: {
      type: [leadershipProfileSchema], default: [
        {
          role: "CHAIRMAN",
          name: "Shri Vijay Sharma",
          bio: "An interior designer and entrepreneur, Shri Vijay Sharma helped establish Namo Gange Trust in 2015. A serious illness deepened his commitment to sewa. As Chairman, he guides the Trust's programmes across wellness, women's empowerment, environmental care, arts and humanitarian service.",
          image: "",
          link: { href: "#chairmans-message", label: "Read the Chairman's Message" },
        },
        {
          role: "FOUNDER & SPIRITUAL GUIDE",
          name: "Acharya Shri Jagdish Ji Maharaj",
          bio: "Acharya Shri Jagdish Ji Maharaj's guidance helped lay the foundation for Namo Gange Trust in 2015. He encouraged the Trust to put spiritual values into practice through service, promote Yoga and Ayurveda, and share Indian traditions through initiatives such as Shrimad Bhagwat Katha.",
          image: "",
          link: { href: "#who-we-are", label: "Read the Trust's Founding Story" },
        },
      ]
    },
    bottomBanner: { type: leadershipBottomBannerSchema, default: {} },
  },
  { _id: false }
);

const mokshaSewaSchema = new mongoose.Schema(
  {
    label: { type: String, default: "MOKSHA SEWA" },
    heading: { type: String, default: "Dignity in the final journey" },
    logoImage: { type: String, default: "" },
    logoImageAlt: { type: String, default: "" },
    paragraphs: {
      type: [String], default: [
        "Free last-rites assistance in Delhi-NCR for eligible families facing financial hardship, people without family support and authorised unclaimed cases.",
        "Depending on the case, the team can coordinate transport, essential ritual materials and arrangements at the cremation ground.",
      ]
    },
    disclaimer: { type: String, default: "Support is subject to verification, required permissions and availability." },
    cta: { type: ctaSchema, default: { label: "Request Free Sewa", href: "https://mokshasewa.org/" } },
    helplineLabel: { type: String, default: "24×7 HELPLINE" },
    helplineNumber: { type: String, default: "+91 92201 47229" },
    rightImage: { type: String, default: "" },
    rightImageAlt: { type: String, default: "" },
  },
  { _id: false }
);

const actionCardLinkSchema = new mongoose.Schema(
  {
    label: { type: String, required: true, trim: true },
    href: { type: String, required: true, trim: true },
    muted: { type: Boolean, default: false },
  },
  { _id: false }
);

const actionCardSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    desc: { type: String, required: true },
    links: { type: [actionCardLinkSchema], default: [] },
  },
  { _id: false }
);

const workWithUsHeaderSchema = new mongoose.Schema(
  {
    eyebrow: { type: String, default: "WORK WITH US" },
    title: { type: String, default: "Start with a shared purpose." },
    desc: { type: String, default: "Tell us the cause, community or location you want to support. For an institutional proposal, share the programme area, the support you can offer and any reporting requirements. We can then discuss the work, who will do it and how progress will be reported." },
  },
  { _id: false }
);

const workWithUsSchema = new mongoose.Schema(
  {
    header: { type: workWithUsHeaderSchema, default: {} },
    bannerImage: { type: String, default: "" },
    bannerImageAlt: { type: String, default: "" },
    bannerCaption: { type: String, default: "Visual" },
    actionCards: {
      type: [actionCardSchema], default: [
        {
          title: "CSR & Corporate Partners",
          desc: "Discuss support for a defined programme, employee volunteering or a local initiative. Share the focus area and location so we can assess the fit together.",
          links: [{ label: "Discuss a CSR Partnership", href: "/csr-partnerships" }],
        },
        {
          title: "Public Institutions & Associations",
          desc: "Government departments, charities, foundations, professional bodies and associations can discuss joint outreach, awareness programmes or coordination that draws on each organisation's experience.",
          links: [{ label: "Start an Institutional Enquiry", href: "/contact" }],
        },
        {
          title: "Donors & Volunteers",
          desc: "Offer time, skills or resources to a cause you care about. Tell us your location and interests so we can guide you to a suitable opportunity.",
          links: [
            { label: "Become a Volunteer", href: "/join" },
            { label: "Donate to Moksha Sewa", href: "/donate/moksha-sewa" },
            { label: "Other donation enquiries", href: "/contact", muted: true },
          ],
        },
      ]
    },
  },
  { _id: false }
);

const aboutPageSchema = new mongoose.Schema(
  {
    hero: { type: heroSchema, default: {} },
    whoWeAre: { type: whoWeAreSchema, default: {} },
    chairmansMessage: { type: chairmansMessageSchema, default: {} },
    visionMission: { type: visionMissionSchema, default: {} },
    whatWeDo: { type: whatWeDoSchema, default: {} },
    ourImpact: { type: ourImpactSchema, default: {} },
    ourJourney: { type: ourJourneySchema, default: {} },
    leadership: { type: leadershipSchema, default: {} },
    mokshaSewa: { type: mokshaSewaSchema, default: {} },
    workWithUs: { type: workWithUsSchema, default: {} },
    publish: { type: mongoose.Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      enum: ["Active", "Inactive"],
      default: "Active",
    },
    created_by: {
      type: String,
      required: true,
      trim: true,
    },
    updated_by: {
      type: String,
      default: null,
      trim: true,
    },
  },
  { timestamps: true }
);

aboutPageSchema.index({ status: 1 });

export default mongoose.model("AboutPage", aboutPageSchema);