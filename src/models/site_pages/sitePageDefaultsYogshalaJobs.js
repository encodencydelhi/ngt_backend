export const YOGSHALA_JOBS_PAGE_KEY = "yogshalaJobs";

const title = "The Yogshala Jobs";
const path = "/activities/missions/yogshala-jobs";
const description =
  "Explore yoga, Ayurveda and wellness careers with The Yogshala Jobs. Register as a job seeker or employer, find internships or partner with Namo Gange Trust.";

const dir = "/missions/yogshala-jobs/";

const sections = {
  hero: {
    isActive: true,
    badge: "Health & Holistic Wellness · Namo Gange Trust",
    title,
    domain: "Yogshalajob.com",
    tagline: "Connecting Wellness Talent with Opportunities",
    description:
      "Discover meaningful careers in Yoga, AYUSH, Ayurveda and holistic wellness. Connect skilled professionals with clinics, institutions, wellness centres, resorts and responsible employers.",
    primaryCtaLabel: "Find a Job",
    secondaryCtaLabel: "Register as Employer",
    portalCtaLabel: "Visit Job Portal",
    image: `${dir}hero.webp`,
    imageAlt: "A wellness coordinator with a clipboard, an AYUSH doctor and a yoga teacher talking in a bright yoga studio",
    mobileImage: `${dir}hero-mobile.webp`,
  },
  about: {
    isActive: true,
    eyebrow: "About Yogshala Jobs",
    title: "A career with purpose. A healthier world.",
    paragraph1:
      "Namo Gange Trust is developing Yogshala Jobs to connect wellness professionals with employers across India and beyond. The proposed initiative spans yoga, Ayurveda, naturopathy, nutrition and physiotherapy.",
    paragraph2:
      "For a recent graduate, the first step might be a supervised internship at a wellness centre. An experienced yoga instructor might be ready to lead group classes at a retreat or mentor new teachers.",
    paragraph3:
      "We aim to help studios, clinics and wellness centres describe what each role involves, from daily responsibilities to the qualifications and practical experience they need. These details can help candidates decide where their skills fit before they apply.",
    ctaLabel: "Explore Career Categories",
    image: `${dir}about.webp`,
    imageAlt: "A young yoga professional discussing her profile on a tablet with a senior wellness mentor",
  },
  vision: {
    isActive: true,
    eyebrow: "Why it matters",
    title: "Vision, mission & commitment.",
    intro: "Building a stronger workforce for the health and holistic wellness ecosystem.",
    items: [
      { title: "Our Vision", text: "A trusted career ecosystem for yoga, AYUSH and wellness professionals." },
      { title: "Our Mission", text: "Bring relevant employers and skilled talent together in one accessible platform." },
      { title: "Our Commitment", text: "Promote transparent role information, credential-aware hiring and respectful recruitment." },
      { title: "Our Impact Goal", text: "Support employability, skill development and meaningful career pathways." },
    ],
  },
  categories: {
    isActive: true,
    eyebrow: "Career categories",
    title: "Explore careers across wellness.",
    intro: "Discover specialist and allied roles aligned to your training, experience and interests.",
    ctaLabel: "Explore roles",
    items: [
      {
        title: "Yoga & Meditation",
        text: "Yoga instructors, trainers, meditation facilitators and studio teams.",
        image: `${dir}yoga-meditation.webp`,
        imageAlt: "A yoga teacher guiding a class through a stretch in a studio",
      },
      {
        title: "Ayurveda & AYUSH",
        text: "Eligible AYUSH physicians, therapists and clinic support roles.",
        image: `${dir}ayurveda-ayush.webp`,
        imageAlt: "An Ayurveda doctor in a white coat consulting a patient beside jars of herbs",
      },
      {
        title: "Spa & Wellness",
        text: "Spa therapists, wellness consultants and hospitality support staff.",
        image: `${dir}spa-wellness.webp`,
        imageAlt: "A spa therapist preparing towels and oils in a treatment room",
      },
      {
        title: "Nutrition & Dietetics",
        text: "Qualified nutritionists, dietitians and lifestyle support roles.",
        image: `${dir}nutrition-dietetics.webp`,
        imageAlt: "A nutritionist explaining a balanced meal chart to a client",
      },
      {
        title: "Naturopathy & Integrative Wellness",
        text: "Practitioners, retreat teams and programme coordinators.",
        image: `${dir}naturopathy-wellness.webp`,
        imageAlt: "A naturopathy practitioner speaking with a client at a retreat",
      },
      {
        title: "Physiotherapy & Rehabilitation",
        text: "Qualified physiotherapists, rehab assistants and allied roles.",
        image: `${dir}physiotherapy-rehabilitation.webp`,
        imageAlt: "A physiotherapist helping a woman with a resistance band exercise",
      },
    ],
  },
  opportunities: {
    isActive: true,
    eyebrow: "Find jobs",
    title: "Find the right opportunity.",
    intro: "Search by role, field and location. Explore full-time, part-time, freelance and internships as they become available.",
    roleCtaLabel: "Explore category",
    note: "Sample roles only; actual vacancies and employer details will be displayed on the employment portal when available.",
    items: [
      { type: "Full-time", title: "Yoga Instructor", text: "Studio and fitness-centre roles", category: "Yoga & Meditation" },
      { type: "Full-time", title: "AYUSH Clinic Professional", text: "Role-specific qualifications required", category: "Ayurveda & AYUSH" },
      { type: "Part-time / Freelance", title: "Wellness Therapist", text: "Spa and retreat opportunities", category: "Spa & Wellness" },
      { type: "Internship", title: "Wellness Programme Intern", text: "Supervised learning opportunities", category: "Internship" },
    ],
  },
  candidates: {
    isActive: true,
    eyebrow: "Job seekers",
    title: "For job seekers.",
    intro: "Take the next step in your wellness career, from your first role to a specialist position.",
    primaryCtaLabel: "Register as Job Seeker",
    secondaryCtaLabel: "Go to Job Portal",
    image: `${dir}job-seekers.webp`,
    imageAlt: "A young woman taking notes while a senior mentor guides her career plan",
    items: [
      { title: "Build your professional profile", text: "Showcase your education, certifications, experience and skills." },
      { title: "Discover suitable opportunities", text: "Search by role, location, experience and employment type." },
      { title: "Apply with confidence", text: "Review requirements and share your CV with relevant employers." },
      { title: "Stay informed", text: "Receive application updates and relevant opportunities when available." },
    ],
  },
  employers: {
    isActive: true,
    eyebrow: "Employers & recruiters",
    title: "For employers & recruiters.",
    intro: "Connect with candidates who understand the health and wellness sector.",
    primaryCtaLabel: "Register as Employer",
    secondaryCtaLabel: "Post a Job",
    image: `${dir}employers.webp`,
    imageAlt: "An interview panel from a wellness organisation speaking with a candidate",
    items: [
      { title: "Hire specialised talent", text: "Reach trained professionals and allied wellness teams." },
      { title: "Post a vacancy", text: "Provide responsibilities, eligibility, location and employment type." },
      { title: "Review applicants", text: "Shortlist candidates based on relevant skills and documentation." },
      { title: "Coordinate interviews", text: "Manage communication and selection through an organised recruitment process." },
    ],
  },
  how: {
    isActive: true,
    eyebrow: "How it works",
    title: "How it works.",
    intro: "A transparent journey for candidates and employers.",
    items: [
      { title: "Register", text: "Create a candidate or employer profile." },
      { title: "Complete your details", text: "Add relevant education, skills or organisation requirements." },
      { title: "Connect & apply", text: "Explore roles, submit an application or review suitable candidates." },
      { title: "Interview & engage", text: "Agree next steps directly with the employer; hiring decisions remain with them." },
    ],
  },
  learning: {
    isActive: true,
    eyebrow: "Internships & learning",
    title: "Start strong. Keep growing.",
    intro: "For students, fresh graduates and professionals preparing for the next stage of their careers.",
    primaryCtaLabel: "Internship Interest",
    secondaryCtaLabel: "Partner with Us",
    image: `${dir}internships.webp`,
    imageAlt: "Students listening and taking notes in a wellness training classroom",
    items: [
      { title: "Internships & apprenticeships", text: "Explore supervised learning and industry exposure." },
      { title: "Career readiness", text: "Prepare a CV, portfolio and interview with role-specific guidance." },
      { title: "Professional development", text: "Discover relevant learning, training and certification opportunities." },
      { title: "Campus connect", text: "Institutions can explore placement drives and career sessions." },
    ],
  },
  global: {
    isActive: true,
    eyebrow: "International",
    title: "Explore international opportunities.",
    intro: "Bring Indian wellness skills to a wider ecosystem, subject to actual openings and country-specific requirements.",
    primaryCtaLabel: "International Job Interest",
    image: `${dir}international.webp`,
    imageAlt: "A chef, a spa therapist, a doctor and a wellness practitioner standing together at a resort",
    items: [
      { title: "International wellness centres", text: "Explore relevant resort, studio and healthcare opportunities." },
      { title: "Credential readiness", text: "Confirm licensing, certifications, language and registration requirements." },
      { title: "Work authorisation", text: "Employers and candidates must comply with visa and work-permit rules." },
      { title: "Transparent recruitment", text: "Review written employment terms and verify the recruiter before proceeding." },
    ],
  },
  partnership: {
    isActive: true,
    eyebrow: "Institutional partnerships",
    title: "Build the wellness workforce together.",
    intro: "Collaborate with Namo Gange Trust to connect education, employability and industry requirements.",
    primaryCtaLabel: "Institutional Partnership",
    secondaryCtaLabel: "General Enquiry",
    image: `${dir}partnerships.webp`,
    imageAlt: "Two professionals shaking hands across a desk after a partnership meeting",
    items: [
      { title: "Yoga & AYUSH institutions", text: "Placement support and career-readiness sessions." },
      { title: "Clinics & wellness chains", text: "Role information, recruitment and talent engagement." },
      { title: "Universities & training centres", text: "Internships, campus drives and skill pathways." },
      { title: "Industry associations & CSR", text: "Explore responsible livelihood and workforce development initiatives." },
    ],
  },
  safety: {
    isActive: true,
    eyebrow: "Safe recruitment",
    title: "Responsible & safe recruitment.",
    intro: "Make informed decisions. A platform connection is not a guarantee of employment.",
    ctaLabel: "Report a Concern",
    items: [
      { title: "Clear job details", text: "Check the role, employer, location, responsibilities and offered terms." },
      { title: "Credentials matter", text: "Clinical and regulated roles require applicable professional credentials." },
      { title: "Protect your information", text: "Share only necessary details. Never share passwords or payment OTPs." },
      { title: "Report suspicious activity", text: "Flag misleading offers, pressure to pay or impersonation for review." },
    ],
  },
  faqs: {
    isActive: true,
    eyebrow: "FAQs",
    title: "Frequently asked questions.",
    items: [
      { title: "What is Yogshala Jobs?", text: "A proposed specialised career platform for the Yoga, AYUSH, Ayurveda and wellness ecosystem." },
      { title: "Who can register as a job seeker?", text: "Students, graduates and professionals may express interest. Individual vacancies have role-specific eligibility." },
      { title: "Can employers post vacancies?", text: "Employers can register interest and provide details for vacancy review and publication once the portal is operational." },
      { title: "Are there opportunities for freshers?", text: "Internships and entry-level roles will be displayed when available and relevant." },
      { title: "Can I find jobs outside India?", text: "International opportunities depend on actual employers, qualifications, licensing and work authorisation." },
      { title: "Do I need a professional certificate?", text: "Requirements depend on the position. Regulated clinical roles must meet applicable eligibility rules." },
      { title: "Where do I apply for a job?", text: "Use the job portal to view actual openings and follow the specific application process." },
      { title: "Does registration guarantee a job?", text: "No. Interview, selection and appointment decisions remain with the recruiting employer." },
      { title: "Will registration fees be displayed?", text: "Any applicable terms or charges, if approved, will be shown before the relevant action on the portal." },
      { title: "How can I report a suspicious job offer?", text: "Use the concern form or contact the Trust through its official channels. Avoid sharing sensitive credentials." },
    ],
  },
  careerActions: {
    isActive: true,
    eyebrow: "Get started",
    title: "Turn your wellness expertise into a meaningful career.",
    primaryCtaLabel: "Explore Job Portal",
    secondaryCtaLabel: "Register as Job Seeker",
    tertiaryCtaLabel: "Register as Employer",
  },
};

const isImageKey = (key) => /^(?:image|\w+Image)$/.test(key);
const isAltKey = (key) => /^(?:imageAlt|\w+ImageAlt)$/.test(key);

function field(key) {
  if (isImageKey(key)) return { key, required: true };
  const max =
    key === "intro" || key === "description" || key === "text" || key === "note" || /^paragraph\d+$/.test(key)
      ? 900
      : 250;
  return { key, max, required: !isAltKey(key) };
}

export const YOGSHALA_JOBS_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: "The Yogshala Jobs – Yoga & AYUSH Careers | Namo Gange Trust",
    metaDescription: description,
    h1Tag: title,
    breadcrumbName: title,
    ogTitle: "The Yogshala Jobs – Yoga & AYUSH Careers | Namo Gange Trust",
    ogDescription: description,
    ogImage: sections.hero.image,
    robotsIndex: true,
    robotsFollow: true,
  },
  definition: {
    key: YOGSHALA_JOBS_PAGE_KEY,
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
            label: key === "faqs" ? "FAQs" : "Cards",
            addLabel: key === "faqs" ? "Add FAQ" : "Add card",
            canAdd: key === "faqs",
            min: key === "faqs" ? 1 : section.items.length,
            max: key === "faqs" ? 30 : section.items.length,
            uniqueField: "title",
            fields: Object.keys(section.items[0]).map(field),
          }
        : null,
    })),
  },
};
