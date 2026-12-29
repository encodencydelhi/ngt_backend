/**
 * The search title (30–65 characters) and description (120–155) of the built-in pages, in one place.
 * Saved SEO often still holds a built-in text of an earlier version, copied when the page was first created. Nobody
 * chose that copy, so it follows the text here. A title or description written by the staff never matches one.
 */
const SEARCH_TEXT: Record<string, [title: string, description: string]> = {
  home: ["", "Namo Gange Trust works for a healthy world: a journey of river conservation, health and wellness, volunteering and community service you can join."],
  events: ["Community Events & Activities | Namo Gange Trust", "Explore community events and activities by Namo Gange Trust: wellness workshops, environmental drives and local gatherings, and see how to take part."],
  missions: ["Our Missions & Initiatives | Namo Gange Trust", "Explore the missions and initiatives of Namo Gange Trust: a cleaner Ganga, healthy living, women’s empowerment, art, culture and essential support."],
  services: ["", "Explore the initiatives of Namo Gange Trust in health, nature, culture, women’s empowerment and humanitarian service, and learn how to participate."],
  donate: ["Donate to Trust Causes and Missions | Namo Gange Trust", "Donate to the causes and missions of Namo Gange Trust, including Ganga rejuvenation, Ann Sewa and community care. Choose a cause and see how you can help."],
  career: ["Careers & Current Openings | Namo Gange Trust", "Explore careers and current openings at Namo Gange Trust. Find a role in humanitarian service, communications, CSR or administration."],
  contactUs: ["Contact Us & Office Addresses | Namo Gange Trust", "Contact Namo Gange Trust about our work, volunteering, donations or partnerships. Find our office addresses, phone numbers and email for the right team."],
  media: ["Media & Press Coverage | Namo Gange Trust", "Media and press coverage of Namo Gange Trust: news reports, interviews, videos and press resources about the people and programmes behind our work."],
  blog: ["", "Read the Namo Gange Trust blog for knowledge and stories of sewa, wellness, women’s empowerment, nature and India’s living heritage."],
  eventLanding: ["", "Explore events and programmes by Namo Gange Trust: seminars, competitions, exhibitions and awards. See dates, venues and how to take part."],
  privacyPolicy: ["", "Read the Namo Gange Trust privacy policy: what personal information we collect, how we use and protect it, and how to contact us about your data."],
  refundPolicy: ["", "Read the refund and cancellation policy of Namo Gange Trust for donations, duplicate transactions and event registration fees, and how to make a request."],
  studentCampus: ["", "Student and campus engagement with Namo Gange Trust brings education, values and sewa together through activities for schools, colleges and students."],
  agritechInnovateIndia: ["", "Agritech Innovate India 2027, 21–23 September 2027 at Pragati Maidan, New Delhi: exhibition sectors, knowledge sessions, buyer–seller meets and startups."],
  globalHealthcareAwards: ["Global Healthcare Excellence Award 2027 | Namo Gange Trust", "Global Healthcare Excellence Award 2027 by Namo Gange Trust, 19–21 August at Pragati Maidan, New Delhi: ten categories, eligibility and nomination."],
  arogyaFilmFestival: ["", "Arogya Film Festival by Namo Gange Trust: explore the 2027 Organic Short Film Festival, entry guidelines, screenings, prizes and past award-winning films."],
  shrimadBhagwatKatha: ["", "Shrimad Bhagwat Katha by Namo Gange Trust in Ghaziabad, April 2027: the proposed seven-day programme, past Kathas, and how to host a Katha or offer sewa."],
  aviralGanga: ["", "Aviral Ganga is Namo Gange Trust’s mission for a clean Ganga: ghat care, water conservation, volunteering, CSR partnerships and community action."],
  swachhSwasthBharat: ["", "Join Swachh & Swasth Bharat Sankalp by Namo Gange Trust: park development, plantation, river and pond cleaning, Main Hoon Mali and awareness."],
  bachchonKiRangshala: ["Bachchon Ki Rangshala | Kala & Sanskriti | Namo Gange Trust", "Bachchon Ki Rangshala, a Kala & Sanskriti mission of Namo Gange Trust, brings themed painting competitions and awareness to schools and colleges."],
  annSewa: ["", "Ann Sewa is Namo Gange Trust’s dry ration support for families in need. Request help, get an Ann Sewa bag, donate ration or money, or volunteer."],
  yogshalaJobs: ["", "Explore yoga, AYUSH and wellness careers with The Yogshala Jobs by Namo Gange Trust. Register as a job seeker or employer, or find an internship."],
  theYogshalaClinic: ["", "The Yogshala Clinic by Namo Gange Trust offers Ayurveda and yoga consultations, traditional therapies and Panchakarma on a no-profit, no-loss basis."],
  meriBetiMeraAbhiman: ["", "Meri Beti Mera Abhiman is Namo Gange Trust’s women’s empowerment mission for girls’ dignity, education, safety, skills and equal opportunities."],
  ngtFarms: ["NGT Farms | Organic & Medicinal Farming | Namo Gange Trust", "NGT Farms supports farmers with organic and medicinal plant farming, soil health, training and market access through Bharat Organic Expo."],
  mokshaSewa: ["", "Moksha Sewa offers dignified last-rites assistance in Delhi NCR for eligible families and people without family support. 24×7 helpline 92201 47229."],
  donateAnnSewa: ["", "Donate to Ann Sewa by Namo Gange Trust and help households in need get essential dry rations such as rice, flour and pulses for their daily meals."],
  donateMokshaSewa: ["", "Donate to Moksha Sewa by Namo Gange Trust. Help families arrange dignified last rites and honour those who have no one to perform them."],
  donateDisasterRelief: ["", "Donate to disaster relief by Namo Gange Trust. When a disaster disrupts daily life, help families meet immediate food needs through dry ration kits."],
  donateWomensSkills: ["", "Donate for women’s skills and participation with Namo Gange Trust. Help women build practical skills and take a more active role in their communities."],
  donateHealthCamps: ["", "Donate to health camps by Namo Gange Trust. A check-up close to home makes the first step easier: support community camps and basic screening."],
  donateArogyaSangoshthi: ["", "Donate to Arogya Sangoshthi by Namo Gange Trust. Help bring people and practitioners together to share knowledge about health and holistic wellness."],
  donateGrandMasterYoga: ["", "Donate to The Grand Master of Yoga by Namo Gange Trust. Help more people take part in yoga and build the confidence to practise it regularly."],
  donateAyuryujam: ["", "Donate to Ayuryujam by Namo Gange Trust. Ask how your donation can support the Trust’s work in Ayurveda and yoga, and see the ways to give."],
  donateAyushMitra: ["", "Donate to Ayush Mitra by Namo Gange Trust. Enquire about supporting AYUSH awareness and community outreach, and see the ways to give."],
  donateArogyaFilmFestival: ["", "Donate to the Arogya Film Festival by Namo Gange Trust. Help us use short films to start conversations on health, wellness and organic living."],
  donateAviralGanga: ["", "Donate to Aviral Ganga by Namo Gange Trust. Help protect the Ganga through conservation awareness and community-led action along the river."],
  donateSwachhSwasthBharat: ["", "Donate to Swachh & Swasth Bharat Sankalp by Namo Gange Trust. Help communities care for shared spaces through cleanliness and awareness drives."],
  donatePlantation: ["", "Donate for plantation and conservation with Namo Gange Trust. Help volunteers plant and care for saplings that grow with their neighbourhood."],
  donateRangshala: ["", "Donate to Bachchon Ki Rangshala by Namo Gange Trust. Give children time and materials to explore art and learn traditional techniques with a mentor."],
  donateFolkTribalArt: ["", "Donate for Indian folk and tribal art with Namo Gange Trust. Help keep this knowledge alive through cultural learning and participation."],
  donateBhagwatKatha: ["", "Donate to Shrimad Bhagwat Katha by Namo Gange Trust. Help bring people together for the Katha, shared spiritual learning and community sewa."],
};

/** Built-in texts of earlier versions that are no longer in the defaults, by the page's address */
const EARLIER: Record<string, [titles: string[], descriptions: string[]]> = {
  "/activities/missions": [["Missions | Namo Gange Trust"], ["Community programmes for a cleaner Ganga, healthy living and better access to essential support."]],
  "/media-press": [[], ["Explore Namo Gange Trust press coverage, news and media enquiries."]],
  "/contact": [[], ["Contact Namo Gange Trust about our work, volunteering, donations or partnerships. Find our office addresses, phone numbers and email, and reach the right team."]],
  "/donation-fund-utilisation-policy": [[], ["How voluntary contributions support our charitable work and how funds are managed at Namo Gange Trust."]],
};

interface BuiltInPage { path?: string; seo?: Record<string, unknown> | null }

/** address → earlier built-in text → the text shown now */
const replaced = new Map<string, Map<string, string>>();
const str = (value: unknown) => (typeof value === "string" ? value : "");

/** Puts the search text above into the page defaults and remembers what it replaces */
export function applySearchText(pages: Record<string, BuiltInPage>) {
  const own = Object.entries(SEARCH_TEXT).map(([key, [title, description]]) => ({ page: pages[key], title, description }));
  for (const path of Object.keys(EARLIER)) {
    if (!own.some(({ page }) => page?.path === path)) own.push({ page: Object.values(pages).find((page) => page.path === path)!, title: "", description: "" });
  }
  for (const { page: main, title, description } of own) {
    const { path = "", seo } = main;
    const now = { metaTitle: title || str(seo?.metaTitle), metaDescription: description || str(seo?.metaDescription) };
    const texts = new Map<string, string>();
    // Older programme cards share an address with the page itself; their text may have been saved for it
    for (const page of Object.values(pages).filter((item) => item.path === path)) {
      for (const field of ["metaTitle", "metaDescription"] as const) {
        const before = str(page.seo?.[field]);
        if (before && before !== now[field]) texts.set(before, now[field]);
      }
    }
    const [titles = [], descriptions = []] = EARLIER[path] ?? [];
    for (const before of titles) texts.set(before, now.metaTitle);
    for (const before of descriptions) texts.set(before, now.metaDescription);
    replaced.set(path, texts);
    main.seo = currentSearchText(path, seo);
  }
}

/** The SEO fields of the page at `path`, with every earlier built-in text replaced by the current one */
export function currentSearchText<T extends object | null | undefined>(path: string | undefined, seo: T): T {
  const texts = replaced.get(path ?? "");
  if (!texts || !seo) return seo;
  return Object.fromEntries(Object.entries(seo).map(([field, value]: [string, unknown]) => {
    if (typeof value !== "string") return [field, value];
    if (field !== "openGraphTags") return [field, texts.get(value.trim()) ?? value];
    let tags = value;
    for (const [before, now] of texts) tags = tags.replaceAll(`content="${before}"`, () => `content="${now}"`);
    return [field, tags];
  })) as T;
}
