/*
 * The chat's answers without any AI: fixed words on what the website says about the Trust, its missions, events,
 * donations, joining and contacts, in the language the visitor writes in (English, Hindi, or Hindi in Roman letters).
 * Used whenever the AI is off (CHATBOT_AI, config/env.ts). The facts are those of KNOWLEDGE (chat.prompt.ts), taken from
 * the website: change both together. An answer approved in AI Training still comes first.
 */
import { CONTACT, SITE, type CallbackStep } from "./chat.prompt.ts";

export type Lang = "hi" | "hinglish" | "en";
type Words = { en: string; hi: string; hinglish: string };
type Entry = Words & { id: string; weight: number; find: RegExp; ends?: string };

const OFFICE = CONTACT.helpline2;
const MOKSHA = CONTACT.helpline;
const link = (path: string) => `${SITE}${path}`;

// Whole words, in Roman or Devanagari letters (\b knows only Roman ones)
const words = (list: string) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${list})(?![\\p{L}\\p{M}\\p{N}])`, "giu");
const entry = (id: string, weight: number, find: string, en: string, hi: string, hinglish: string): Entry => ({ id, weight, find: words(find), en, hi, hinglish });

/* ── Events: dates and places as on the website's event pages. `ends`: after it, the answer says the event is over ── */
type EventInfo = { id: string; find: string; name: string; when: Words; place: Words; more: Words; path: string; ends?: string };
const same = (text: string): Words => ({ en: text, hi: text, hinglish: text });
const AUGUST: Words = { en: "19–21 August 2027", hi: "19–21 अगस्त 2027", hinglish: "19–21 August 2027" };
const PRAGATI = (hall: string): Words => ({ en: `${hall}Pragati Maidan, New Delhi`, hi: `${hall}प्रगति मैदान, नई दिल्ली`, hinglish: `${hall}Pragati Maidan, New Delhi` });

const EVENTS: EventInfo[] = [
  {
    id: "ihwe", path: "/event/international-health-wellness-expo", ends: "2027-08-21", when: AUGUST, place: PRAGATI("Hall No. 12, "),
    find: "ihwe|(?:international )?health (?:and |& |n )?wellness expo|wellness expo|health expo|हेल्थ (?:एंड |एवं )?वेलनेस एक्सपो|वेलनेस एक्सपो",
    name: "International Health & Wellness Expo (IHWE), 10th edition",
    more: {
      en: "It covers healthcare, AYUSH, wellness, nutrition and medical technology. The visitor, stall, buyer–seller meet and partner forms are on its page.",
      hi: "इसमें हेल्थकेयर, आयुष, वेलनेस, पोषण और मेडिकल टेक्नोलॉजी शामिल हैं। विज़िटर, स्टॉल, बायर–सेलर मीट और पार्टनर के फ़ॉर्म इसके पेज पर हैं।",
      hinglish: "Isme healthcare, AYUSH, wellness, nutrition aur medical technology shamil hain. Visitor, stall, buyer–seller meet aur partner ke form iske page par hain.",
    },
  },
  {
    id: "organic-expo", path: "/event/bharat-organic-expo-2027", ends: "2027-08-21", when: AUGUST, place: PRAGATI("Hall No. 12A, "),
    find: "(?:bharat )?organic expo|ऑर्गेनिक एक्सपो|भारत ऑर्गेनिक", name: "Bharat Organic Expo 2027",
    more: { en: "Enquiry forms are on its page.", hi: "पूछताछ के फ़ॉर्म इसके पेज पर हैं।", hinglish: "Enquiry ke form iske page par hain." },
  },
  {
    id: "sangoshthi", path: "/event/arogya-sangoshthi", ends: "2027-08-21", when: AUGUST, place: PRAGATI("Hall No. 12, "),
    find: "(?:arogya )?san?ngo?sh?th?i|sangosthi|sangoshti|आरोग्य संगोष्ठी|संगोष्ठी|seminar|सेमिनार|abstract", name: "Arogya Sangoshthi, 19th edition",
    more: {
      en: "It is an AYUSH and wellness seminar. Delegate registration and abstracts: info@arogyasangoshthi.com.",
      hi: "यह आयुष और वेलनेस पर सेमिनार है। डेलीगेट रजिस्ट्रेशन और ऐब्स्ट्रैक्ट के लिए: info@arogyasangoshthi.com",
      hinglish: "Yeh AYUSH aur wellness par seminar hai. Delegate registration aur abstract ke liye: info@arogyasangoshthi.com",
    },
  },
  {
    id: "grand-master", path: "/event/grand-master-of-yoga", ends: "2027-08-21",
    find: "(?:the )?grand ?master(?: of yoga)?|yoga (?:championship|competition|contest|pratiyogita)|ग्रैंड ?मास्टर|योग(?:ा)? (?:प्रतियोगिता|चैंपियनशिप)", name: "The Grand Master of Yoga 2027, 3rd edition",
    when: {
      en: "registration 1 January – 1 June 2027; shortlisted rounds 16–18 July 2027; Grand Finale 19–21 August 2027",
      hi: "रजिस्ट्रेशन 1 जनवरी – 1 जून 2027; चुने गए प्रतिभागियों के राउंड 16–18 जुलाई 2027; ग्रैंड फ़िनाले 19–21 अगस्त 2027",
      hinglish: "registration 1 January – 1 June 2027; shortlisted rounds 16–18 July 2027; Grand Finale 19–21 August 2027",
    },
    place: { en: "rounds in Mohan Nagar, Ghaziabad; finale in New Delhi", hi: "राउंड मोहन नगर, गाज़ियाबाद में; फ़िनाले नई दिल्ली में", hinglish: "rounds Mohan Nagar, Ghaziabad mein; finale New Delhi mein" },
    more: {
      en: "The fee is ₹2,500 per participant. Adult track: 18+ on 1 June 2027, with a yoga course certificate. Junior track: ages 8–17, with a parent's consent.",
      hi: "फ़ीस ₹2,500 प्रति प्रतिभागी है। एडल्ट ट्रैक: 1 जून 2027 को 18+ उम्र, योग कोर्स के सर्टिफ़िकेट के साथ। जूनियर ट्रैक: 8–17 वर्ष, माता-पिता की सहमति के साथ।",
      hinglish: "Fees ₹2,500 per participant hai. Adult track: 1 June 2027 ko 18+ umar, yoga course certificate ke saath. Junior track: 8–17 saal, parents ki sahmati ke saath.",
    },
  },
  {
    id: "film-festival", path: "/event/arogya-film-festival", ends: "2027-08-21",
    find: "(?:arogya )?film (?:festival|fest|submission)|films?|filmmakers?|फ़िल्म|फिल्म|फ़िल्म फ़ेस्टिवल|फिल्म फेस्टिवल", name: "Arogya Film Festival 2027",
    when: {
      en: "filmmaker registration 1 January – 1 June 2027; film submission until 15 July 2027; screenings 20–21 July 2027; finale 19–21 August 2027",
      hi: "फ़िल्ममेकर रजिस्ट्रेशन 1 जनवरी – 1 जून 2027; फ़िल्म जमा करने की आख़िरी तारीख़ 15 जुलाई 2027; स्क्रीनिंग 20–21 जुलाई 2027; फ़िनाले 19–21 अगस्त 2027",
      hinglish: "filmmaker registration 1 January – 1 June 2027; film submission 15 July 2027 tak; screenings 20–21 July 2027; finale 19–21 August 2027",
    },
    place: { en: "finale at Pragati Maidan, New Delhi", hi: "फ़िनाले प्रगति मैदान, नई दिल्ली में", hinglish: "finale Pragati Maidan, New Delhi mein" },
    more: { en: "Prizes are ₹51,000, ₹31,000 and ₹21,000.", hi: "पुरस्कार ₹51,000, ₹31,000 और ₹21,000 हैं।", hinglish: "Prizes ₹51,000, ₹31,000 aur ₹21,000 hain." },
  },
  {
    id: "awards", path: "/event/global-healthcare-excellence-awards", ends: "2027-08-21", when: AUGUST, place: PRAGATI("Hall No. 12, "),
    find: "(?:healthcare |excellence )*awards?|nominations?|nominate|अवॉर्ड|अवार्ड|पुरस्कार|नामांकन", name: "Namo Gange Global Healthcare Excellence Awards, 4th edition",
    more: { en: "These are the planned dates, along with IHWE. The nomination enquiry form is on its page.", hi: "ये तय की गई संभावित तारीख़ें हैं, IHWE के साथ। नामांकन पूछताछ का फ़ॉर्म इसके पेज पर है।", hinglish: "Yeh planned dates hain, IHWE ke saath. Nomination enquiry ka form iske page par hai." },
  },
  {
    id: "katha", path: "/event/shrimad-bhagwat-katha", ends: "2027-04-30",
    find: "(?:shri?mad )?bhag(?:wat|vat|wad|vad)(?: katha)?|katha|श्रीमद्(?: ?भागवत)?(?: कथा)?|भागवत(?: कथा)?|कथा", name: "Shrimad Bhagwat Katha",
    when: { en: "April 2027 (exact dates to be announced)", hi: "अप्रैल 2027 (सही तारीख़ें बाद में बताई जाएँगी)", hinglish: "April 2027 (exact dates baad mein batayi jayengi)" },
    place: { en: "Ghaziabad (venue to be announced)", hi: "गाज़ियाबाद (स्थान बाद में बताया जाएगा)", hinglish: "Ghaziabad (venue baad mein bataya jayega)" },
    more: { en: "For updates, sewa or hosting, use the form on its page.", hi: "अपडेट, सेवा या आयोजन के लिए इसके पेज का फ़ॉर्म भरें।", hinglish: "Updates, sewa ya hosting ke liye iske page ka form bharein." },
  },
  {
    id: "agritech", path: "/event/agritech-innovate-india", ends: "2027-09-23", place: PRAGATI(""),
    find: "agri ?tech(?: innovate)?(?: india)?|एग्री ?टेक", name: "Agritech Innovate India 2027",
    when: { en: "21–23 September 2027", hi: "21–23 सितंबर 2027", hinglish: "21–23 September 2027" },
    more: { en: "Details and enquiry are on its page.", hi: "जानकारी और पूछताछ इसके पेज पर है।", hinglish: "Details aur enquiry iske page par hain." },
  },
  {
    id: "himalayan", path: "/event/indo-himalayan-expo", ends: "2027-10-21",
    find: "(?:indo )?himalayan?(?: expo)?|हिमालय(?:न)?(?: एक्सपो)?", name: "Indo Himalayan Expo 2027, 3rd edition",
    when: { en: "19–21 October 2027", hi: "19–21 अक्टूबर 2027", hinglish: "19–21 October 2027" },
    place: { en: "Haridwar, Uttarakhand (exact venue to be shared)", hi: "हरिद्वार, उत्तराखंड (सही स्थान बाद में बताया जाएगा)", hinglish: "Haridwar, Uttarakhand (exact venue baad mein bataya jayega)" },
    more: { en: "Details and enquiry are on its page.", hi: "जानकारी और पूछताछ इसके पेज पर है।", hinglish: "Details aur enquiry iske page par hain." },
  },
];

const eventEntry = (e: EventInfo): Entry => ({
  id: e.id,
  weight: 5,
  find: words(e.find),
  ends: e.ends,
  en: `${e.name}\nWhen: ${e.when.en}\nWhere: ${e.place.en}\n${e.more.en}\n${link(e.path)}`,
  hi: `${e.name}\nकब: ${e.when.hi}\nकहाँ: ${e.place.hi}\n${e.more.hi}\n${link(e.path)}`,
  hinglish: `${e.name}\nKab: ${e.when.hinglish}\nKahan: ${e.place.hinglish}\n${e.more.hinglish}\n${link(e.path)}`,
});

const today = (now: Date) => now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const eventList = (lang: Lang, now: Date) => {
  const coming = EVENTS.filter((e) => !e.ends || e.ends >= today(now));
  const head = { en: "Our upcoming events:", hi: "हमारे आने वाले कार्यक्रम:", hinglish: "Hamare aane wale events:" }[lang];
  const none = { en: "The next events will be announced on this page:", hi: "अगले कार्यक्रमों की जानकारी इस पेज पर दी जाएगी:", hinglish: "Agle events ki jaankari is page par di jayegi:" }[lang];
  const tail = { en: "Ask me about any one of them. All events:", hi: "किसी भी कार्यक्रम के बारे में मुझसे पूछिए। सभी कार्यक्रम:", hinglish: "Kisi bhi event ke baare mein mujhse poochhiye. Sabhi events:" }[lang];
  if (!coming.length) return `${none} ${link("/event")}`;
  return `${head}\n${coming.map((e) => `• ${e.name}: ${e.when[lang].split("; ").pop()}`).join("\n")}\n\n${tail} ${link("/event")}`;
};

/* ── Everything else. A higher weight wins when a message names two things ("Ann Sewa ke liye donate": donating) ── */
const ENTRIES: Entry[] = [
  ...EVENTS.map(eventEntry),

  // Urgent first
  entry("distress", 10, "suicide|suicidal|kill myself|end my life|khud ?kh?ushi|aa?tma ?hatya|marna chaht[aei]\\S*|mar jaana chaht\\S*|jeena nahi\\S* chaht\\S*|आत्महत्या|ख़ुदकुशी|खुदकुशी|मरना चाहत\\S*|जीना नहीं चाहत\\S*",
    "I'm really sorry you are going through this. Please talk to someone right now: Tele-MANAS 14416 (free, 24×7), or 112 if you are in danger. If you can, stay with someone you trust.",
    "मुझे बहुत दुख है कि आप इस समय इतनी तकलीफ़ में हैं। कृपया अभी किसी से बात कीजिए: टेली-मानस 14416 (नि:शुल्क, 24×7), और ख़तरा हो तो 112। हो सके तो किसी अपने के साथ रहिए।",
    "Mujhe bahut dukh hai ki aap is samay itni takleef mein hain. Kripya abhi kisi se baat kijiye: Tele-MANAS 14416 (free, 24×7), aur khatra ho to 112. Ho sake to kisi apne ke saath rahiye."),
  entry("emergency", 9, "ambulance|accident|unconscious|behosh|heart attack|bleeding|एम्बुलेंस|एंबुलेंस|दुर्घटना|एक्सीडेंट|बेहोश|हार्ट अटैक",
    `If someone is hurt or unwell, please call 108 (ambulance) or 112 right now. The Trust does not run an ambulance for patients. For last-rites help after a death, call Moksha Sewa on ${MOKSHA} (24×7).`,
    `अगर किसी को चोट लगी है या तबीयत ख़राब है तो कृपया अभी 108 (एम्बुलेंस) या 112 पर कॉल करें। ट्रस्ट मरीज़ों के लिए एम्बुलेंस नहीं चलाता। निधन के बाद अंतिम संस्कार में सहायता के लिए मोक्ष सेवा: ${MOKSHA} (24×7)।`,
    `Agar kisi ko chot lagi hai ya tabiyat kharab hai to kripya abhi 108 (ambulance) ya 112 par call karein. Trust patients ke liye ambulance nahi chalata. Nidhan ke baad antim sanskar mein sahayata ke liye Moksha Sewa: ${MOKSHA} (24×7).`),
  entry("bereaved", 8, "dehant|nidhan|death ho\\S*|mrityu ho\\S*|expire ho\\S*|passed away|has died|(?:guzar|gujar|chal base) ?(?:gay\\S*|ga[ei])?|nahi rahe|dead body|देहांत|निधन|मृत्यु हो\\S*|गुज़र गए|गुजर गए|नहीं रहे|चल बसे",
    `I'm deeply sorry for your loss. For last-rites help, please call or WhatsApp Moksha Sewa now: ${MOKSHA} (24×7). The help is free for eligible families in Delhi NCR; the team will confirm what can be arranged.`,
    `आपके दुख में हम आपके साथ हैं। अंतिम संस्कार में सहायता के लिए कृपया अभी मोक्ष सेवा को कॉल या WhatsApp करें: ${MOKSHA} (24×7)। दिल्ली एनसीआर में पात्र परिवारों के लिए यह सहायता नि:शुल्क है; क्या व्यवस्था हो सकती है, यह टीम बताएगी।`,
    `Aapke dukh mein hum aapke saath hain. Antim sanskar mein sahayata ke liye kripya abhi Moksha Sewa ko call ya WhatsApp karein: ${MOKSHA} (24×7). Delhi NCR mein eligible parivaron ke liye yeh sahayata free hai; kya vyavastha ho sakti hai, yeh team batayegi.`),

  // Donating
  entry("receipt", 6, "80 ?-?g|receipts?|raseed|rasid|tax (?:benefit|exemption|rebate|deduction|chhoot|certificate)|रसीद|टैक्स|कर छूट",
    `On the donation form you can ask for 80G details by giving your PAN and address. If a receipt is missing or wrong, send the date, amount and payment reference to ${CONTACT.email} or call ${OFFICE}. Please don't share your PAN or bank details in this chat.`,
    `दान के फ़ॉर्म में अपना पैन और पता देकर आप 80G का विवरण माँग सकते हैं। रसीद न मिले या ग़लत हो तो तारीख़, राशि और पेमेंट रेफ़रेंस ${CONTACT.email} पर भेजें या ${OFFICE} पर कॉल करें। कृपया पैन या बैंक की जानकारी इस चैट में न लिखें।`,
    `Donation form mein apna PAN aur address dekar aap 80G details maang sakte hain. Receipt na mile ya galat ho to date, amount aur payment reference ${CONTACT.email} par bhejein ya ${OFFICE} par call karein. Kripya PAN ya bank details is chat mein na likhein.`),
  entry("payment-problem", 6, "refunds?|payment (?:fail\\S*|failed|problem|issue|nahi\\S*)|(?:amount|paisa|paise|money) (?:debit\\S*|kat\\S*|deducted|wapas|cut)|debited|transaction failed|रिफंड|रिफ़ंड|पैसे? (?:कट\\S*|वापस)|पेमेंट (?:फेल|फ़ेल)",
    `Please send the date, amount and payment reference to ${CONTACT.email} or call ${OFFICE}, so the team can check your payment. Don't pay again until they confirm. Refund policy: ${link("/refund-policy")}`,
    `कृपया तारीख़, राशि और पेमेंट रेफ़रेंस ${CONTACT.email} पर भेजें या ${OFFICE} पर कॉल करें, ताकि टीम आपका पेमेंट जाँच सके। उनकी पुष्टि से पहले दोबारा पेमेंट न करें। रिफंड नीति: ${link("/refund-policy")}`,
    `Kripya date, amount aur payment reference ${CONTACT.email} par bhejein ya ${OFFICE} par call karein, taaki team aapka payment check kar sake. Unki pushti se pehle dobara payment na karein. Refund policy: ${link("/refund-policy")}`),
  entry("safe-payment", 5, "bank (?:account|details?)|account number|upi(?: id)?|qr(?: code)?|ifsc|बैंक (?:खाता|अकाउंट|डिटेल\\S*)|यूपीआई|क्यूआर",
    `Please donate only through our website, or with the official details the Trust team sends you, never to a personal account or QR: ${link("/donate")}\nTo ask for the official details, call ${OFFICE}.`,
    `कृपया दान केवल हमारी वेबसाइट से, या ट्रस्ट की टीम के भेजे आधिकारिक विवरण पर ही करें; किसी निजी खाते या QR पर नहीं: ${link("/donate")}\nआधिकारिक विवरण के लिए ${OFFICE} पर कॉल करें।`,
    `Kripya daan sirf hamari website se, ya Trust ki team ke bheje official details par hi karein; kisi personal account ya QR par nahi: ${link("/donate")}\nOfficial details ke liye ${OFFICE} par call karein.`),
  entry("fund-use", 5, "(?:donation|daan|paise?|funds?)(?: \\S+){0,3} (?:use\\S*|kahan jata|kahan lagta|utili[sz]\\S*)|(?:how|where)(?: \\S+){0,3} (?:donations?|funds?|money)(?: \\S+){0,2} (?:used|spent|go\\S*)|दान(?: \\S+){0,3} (?:उपयोग|इस्तेमाल)",
    `How donations are used is explained in our fund utilisation policy: ${link("/donation-fund-utilisation-policy")}\nYou can also pick the mission you want to support on the Donate page.`,
    `दान का उपयोग कैसे होता है, यह हमारी फंड उपयोग नीति में बताया गया है: ${link("/donation-fund-utilisation-policy")}\nआप दान पेज पर अपनी पसंद का मिशन भी चुन सकते हैं।`,
    `Daan ka upyog kaise hota hai, yeh hamari fund utilisation policy mein bataya gaya hai: ${link("/donation-fund-utilisation-policy")}\nAap Donate page par apni pasand ka mission bhi chun sakte hain.`),
  entry("donate", 4, "donat\\S*|daan|dan dena|contribut\\S*|chanda|sahyog (?:karna|dena|rashi)|paise? (?:dena|dene|bhejna)|दान|डोनेट|डोनेशन|चंदा|आर्थिक सहयोग|सहयोग (?:करना|देना)",
    `Thank you for wanting to help. You can support 17 missions here: ${link("/donate")}\nAnn Sewa and Moksha Sewa take online donations. For other missions, send a donation enquiry and the team shares the official details. Need help? Call ${OFFICE}.`,
    `सहयोग की भावना के लिए धन्यवाद। आप यहाँ से 17 मिशनों को सहयोग दे सकते हैं: ${link("/donate")}\nअन्न सेवा और मोक्ष सेवा के लिए ऑनलाइन दान होता है। बाकी मिशनों के लिए दान पूछताछ भेजें, टीम आधिकारिक विवरण देगी। मदद के लिए ${OFFICE} पर कॉल करें।`,
    `Sahyog ki bhavna ke liye dhanyavaad. Aap yahan se 17 missions ko support kar sakte hain: ${link("/donate")}\nAnn Sewa aur Moksha Sewa ke liye online donation hota hai. Baaki missions ke liye donation enquiry bhejein, team official details degi. Madad ke liye ${OFFICE} par call karein.`),

  // Joining
  entry("volunteer", 4, "volunt\\S*|swa?yam ?sewa?k\\S*|swayamsewa|sewa (?:karna|karni|dena) chaht\\S*|judna chaht\\S*|kaise jud\\S*|join (?:karna|you|us|the trust|ngo|trust)|स्वयंसेव\\S*|वॉलंटियर|वालंटियर|जुड़ना चाहत\\S*|कैसे जुड़\\S*|सेवा करना चाहत\\S*",
    `You are welcome to volunteer, alone or as a group: packing and distributing ration kits, clean-ups and tree care, wellness programmes, art workshops for children, or social media. Fill this form and the Trust will contact you: ${link("/join/volunteer")}`,
    `आप अकेले या समूह में स्वयंसेवक बन सकते हैं: राशन किट पैक और वितरण, सफ़ाई और पेड़ों की देखभाल, वेलनेस कार्यक्रम, बच्चों की कला कार्यशालाएँ या सोशल मीडिया। यह फ़ॉर्म भरें, ट्रस्ट आपसे संपर्क करेगा: ${link("/join/volunteer")}`,
    `Aap akele ya group mein volunteer ban sakte hain: ration kit pack aur vitran, safai aur pedon ki dekhbhal, wellness programmes, bachchon ki art workshops ya social media. Yeh form bharein, Trust aapse sampark karega: ${link("/join/volunteer")}`),
  entry("membership", 4, "member(?:ship)?s?|sadasya\\S*|सदस्य\\S*|मेंबर\\S*",
    `To become a member of the Trust, fill the membership form: ${link("/join/memberForm")}\nFor questions, call ${OFFICE}.`,
    `ट्रस्ट का सदस्य बनने के लिए सदस्यता फ़ॉर्म भरें: ${link("/join/memberForm")}\nसवाल हो तो ${OFFICE} पर कॉल करें।`,
    `Trust ka member banne ke liye membership form bharein: ${link("/join/memberForm")}\nSawal ho to ${OFFICE} par call karein.`),
  entry("career", 4, "careers?|jobs?|naukri|vacanc\\S*|hiring|internships?|intern|recruit\\S*|resume|नौकरी|करियर|कैरियर|वैकेंसी|इंटर्नशिप|भर्ती",
    `Open positions at the Trust, and how to apply, are on our Careers page: ${link("/career")}`,
    `ट्रस्ट में नौकरी के अवसर और आवेदन का तरीका हमारे करियर पेज पर है: ${link("/career")}`,
    `Trust mein naukri ke avsar aur apply karne ka tareeka hamare Careers page par hai: ${link("/career")}`),
  entry("csr", 4, "csr|partner(?:ship)?s?|sponsor\\S*|collaborat\\S*|corporate|tie ?-?up|सीएसआर|साझेदारी|पार्टनर\\S*|स्पॉन्सर\\S*",
    `Companies, institutions and NGOs can plan a local project with the Trust. Share the service area, the location and what you can contribute: ${link("/csr-partnerships")}\nOr call ${CONTACT.franchise}.`,
    `कंपनियाँ, संस्थाएँ और एनजीओ ट्रस्ट के साथ स्थानीय प्रोजेक्ट बना सकते हैं। सेवा का क्षेत्र, स्थान और आपका योगदान यहाँ बताएँ: ${link("/csr-partnerships")}\nया ${CONTACT.franchise} पर कॉल करें।`,
    `Companies, institutions aur NGOs Trust ke saath local project bana sakte hain. Service area, location aur aapka yogdaan yahan batayein: ${link("/csr-partnerships")}\nYa ${CONTACT.franchise} par call karein.`),
  entry("campus", 4, "campus|schools?|colleges?|students?|universit\\S*|vidyarthi|स्कूल|कॉलेज|छात्र\\S*|विद्यार्थी|विश्वविद्यालय",
    `Schools, colleges and students can take part in our programmes or ask for one on campus: ${link("/student-campus-engagement")}`,
    `स्कूल, कॉलेज और विद्यार्थी हमारे कार्यक्रमों में भाग ले सकते हैं या अपने कैंपस में कार्यक्रम के लिए कह सकते हैं: ${link("/student-campus-engagement")}`,
    `Schools, colleges aur students hamare programmes mein bhaag le sakte hain ya apne campus mein programme ke liye keh sakte hain: ${link("/student-campus-engagement")}`),
  entry("stall", 4, "stalls?|exhibit\\S*|visitor pass|entry pass|passes|tickets?|स्टॉल|प्रदर्शनी|टिकट|पास चाहिए",
    `Stall, visitor and partner forms are on each event's own page. Which event is it for? All events: ${link("/event")}\nVisitor pass terms are published before each edition.`,
    `स्टॉल, विज़िटर और पार्टनर के फ़ॉर्म हर कार्यक्रम के अपने पेज पर हैं। आपको किस कार्यक्रम के लिए चाहिए? सभी कार्यक्रम: ${link("/event")}\nविज़िटर पास की शर्तें कार्यक्रम से पहले बताई जाती हैं।`,
    `Stall, visitor aur partner ke form har event ke apne page par hain. Aapko kis event ke liye chahiye? Sabhi events: ${link("/event")}\nVisitor pass ki sharten event se pehle batayi jaati hain.`),

  // Missions
  entry("moksha-sewa", 3, "moks?h?a?(?: sewa)?|antim ?sanskar|last rites?|funeral|cremation|shamshan|hearse|lawaris|unclaimed|मोक्ष(?: सेवा)?|अंतिम ?संस्कार|अंत्येष्टि|दाह ?संस्कार|श्मशान|लावारिस",
    `Moksha Sewa is the Trust's free last-rites assistance for eligible families in financial hardship, people without family support and authorised unclaimed cases, in Delhi NCR. It helps with final-journey transport, cremation coordination and ritual materials.\nHelpline, 24×7: ${MOKSHA} (call or WhatsApp). The team confirms eligibility.\n${link("/activities/missions/moksha-sewa")}`,
    `मोक्ष सेवा ट्रस्ट की नि:शुल्क अंतिम संस्कार सहायता है: आर्थिक कठिनाई वाले पात्र परिवारों, बेसहारा लोगों और अधिकृत लावारिस मामलों के लिए, दिल्ली एनसीआर में। इसमें अंतिम यात्रा का वाहन, दाह संस्कार का समन्वय और पूजन सामग्री में मदद मिलती है।\nहेल्पलाइन 24×7: ${MOKSHA} (कॉल या WhatsApp)। पात्रता टीम बताती है।\n${link("/activities/missions/moksha-sewa")}`,
    `Moksha Sewa Trust ki free antim sanskar sahayata hai: aarthik kathinai wale eligible parivaron, besahara logon aur authorised lawaris cases ke liye, Delhi NCR mein. Isme antim yatra ka vaahan, cremation coordination aur poojan samagri mein madad milti hai.\nHelpline 24×7: ${MOKSHA} (call ya WhatsApp). Eligibility team batati hai.\n${link("/activities/missions/moksha-sewa")}`),
  entry("ann-sewa", 3, "an+a? ?sewa|ration|rashan|food|khana|bhojan|meals?|अन्न ?सेवा|राशन|भोजन|खाना",
    `Ann Sewa gives dry ration (rice, flour, pulses and other staples) to households and institutions in need; it does not give cooked meals. You can ask for help, refer a family, or fill an Ann Sewa Bag with sealed dry ration that a volunteer collects: ${link("/activities/missions/ann-sewa")}`,
    `अन्न सेवा में ज़रूरतमंद परिवारों और संस्थाओं को सूखा राशन (चावल, आटा, दाल आदि) दिया जाता है; पका हुआ भोजन नहीं। आप सहायता माँग सकते हैं, किसी परिवार के बारे में बता सकते हैं, या अन्न सेवा बैग में पैक सूखा राशन भर सकते हैं जिसे स्वयंसेवक ले जाते हैं: ${link("/activities/missions/ann-sewa")}`,
    `Ann Sewa mein zarooratmand parivaron aur sansthaon ko sookha ration (chawal, aata, dal aadi) diya jaata hai; paka hua khana nahi. Aap sahayata maang sakte hain, kisi parivar ke baare mein bata sakte hain, ya Ann Sewa Bag mein packed sookha ration bhar sakte hain jise volunteer le jaate hain: ${link("/activities/missions/ann-sewa")}`),
  entry("disaster", 3, "disaster|flood|baa?dh|earthquake|aapda|आपदा|बाढ़|भूकंप",
    `When a disaster disrupts daily life, the Trust helps with dry ration relief. To ask for help or to support it, call ${OFFICE}.`,
    `आपदा के समय ट्रस्ट सूखे राशन से राहत में मदद करता है। सहायता माँगने या सहयोग के लिए ${OFFICE} पर कॉल करें।`,
    `Aapda ke samay Trust sookhe ration se rahat mein madad karta hai. Sahayata maangne ya sahyog ke liye ${OFFICE} par call karein.`),
  entry("meri-beti", 3, "meri beti(?: mera abh?imaa?n)?|beti|girls?|women|mahila\\S*|ladki\\S*|मेरी बेटी(?: मेरा अभिमान)?|बेटी|बेटियों|महिला\\S*|लड़कि\\S*|नारी",
    `Meri Beti Mera Abhiman works for girls' education, rights and safety through school and college outreach, with mentoring and learning material for girls and practical skills for women: ${link("/activities/missions/meri-beti-mera-abhiman")}`,
    `मेरी बेटी मेरा अभिमान स्कूल-कॉलेज कार्यक्रमों से बेटियों की शिक्षा, अधिकार और सुरक्षा के लिए काम करता है, साथ में बेटियों को मार्गदर्शन व पढ़ाई की सामग्री और महिलाओं को व्यावहारिक कौशल: ${link("/activities/missions/meri-beti-mera-abhiman")}`,
    `Meri Beti Mera Abhiman school-college programmes se betiyon ki shiksha, adhikar aur suraksha ke liye kaam karta hai, saath mein betiyon ko mentoring aur padhai ki samagri, aur mahilaon ko practical skills: ${link("/activities/missions/meri-beti-mera-abhiman")}`),
  entry("clinic", 4, "clinics?|vaidh?ya ?shala|yogshala clinic|panch ?karma|treatment|ilaa?j|doctor|appointment|क्लिनिक|क्लीनिक|वैद्यशाला|पंचकर्म|इलाज|उपचार|डॉक्टर",
    `The Trust has two associated clinics for Ayurveda, Panchakarma and yoga, on a no-profit, no-loss basis. Families in financial hardship can request free treatment; the clinic decides eligibility. Book or request here:\nYogshala Clinic: ${link("/activities/missions/the-yogshala-clinic")}\nVaidhyashala Clinic: ${link("/activities/missions/vaidhyashala-clinic")}`,
    `ट्रस्ट से जुड़े दो क्लिनिक हैं, जहाँ आयुर्वेद, पंचकर्म और योग की सेवा बिना लाभ-हानि के दी जाती है। आर्थिक कठिनाई वाले परिवार नि:शुल्क उपचार के लिए कह सकते हैं; पात्रता क्लिनिक तय करता है। अपॉइंटमेंट या अनुरोध यहाँ करें:\nयोगशाला क्लिनिक: ${link("/activities/missions/the-yogshala-clinic")}\nवैद्यशाला क्लिनिक: ${link("/activities/missions/vaidhyashala-clinic")}`,
    `Trust se jude do clinic hain, jahan Ayurveda, Panchakarma aur yoga ki sewa no-profit, no-loss par di jaati hai. Aarthik kathinai wale parivar free treatment ke liye keh sakte hain; eligibility clinic tay karta hai. Appointment ya request yahan karein:\nYogshala Clinic: ${link("/activities/missions/the-yogshala-clinic")}\nVaidhyashala Clinic: ${link("/activities/missions/vaidhyashala-clinic")}`),
  entry("health", 3, "yoga?|health(?: camps?)?|wellness|swasthya|ayush(?: mitra)?|ayurved\\S*|arogya(?: mantra)?|योग|स्वास्थ्य|आयुष(?: मित्र)?|आयुर्वेद|आरोग्य(?: मंत्र)?|हेल्थ",
    `Our health work includes community yoga, wellness programmes, health camps with basic screening, and clear information on AYUSH.\nAyush Mitra: ${link("/activities/missions/ayush-mitra")}\nArogya Mantra (talks with experts): ${link("/activities/missions/arogya-mantra")}`,
    `हमारे स्वास्थ्य कार्यों में सामुदायिक योग, वेलनेस कार्यक्रम, बुनियादी जाँच वाले स्वास्थ्य शिविर और आयुष की सही जानकारी शामिल है।\nआयुष मित्र: ${link("/activities/missions/ayush-mitra")}\nआरोग्य मंत्र (विशेषज्ञों से बातचीत): ${link("/activities/missions/arogya-mantra")}`,
    `Hamare health kaam mein community yoga, wellness programmes, basic screening wale health camp aur AYUSH ki sahi jaankari shamil hai.\nAyush Mitra: ${link("/activities/missions/ayush-mitra")}\nArogya Mantra (experts se baatcheet): ${link("/activities/missions/arogya-mantra")}`),
  // ("Ganga" alone is the assistant's own name, so the river needs a word of its own)
  entry("aviral-ganga", 3, "aviral(?: ganga)?|ganga (?:ji|nadi|river|safai|cleaning|ghats?)|(?:clean|save) ganga|ghats?|अविरल(?: गंगा)?|गंगा (?:जी|नदी|सफाई|सफ़ाई|घाट)|घाट\\S*",
    `Aviral Ganga cares for the river Ganga and its ghats through awareness and community participation: ${link("/activities/missions/aviral-ganga")}`,
    `अविरल गंगा जागरूकता और जन-भागीदारी से गंगा जी और घाटों की देखभाल का मिशन है: ${link("/activities/missions/aviral-ganga")}`,
    `Aviral Ganga jagrukta aur jan-bhagidari se Ganga ji aur ghaton ki dekhbhal ka mission hai: ${link("/activities/missions/aviral-ganga")}`),
  entry("swachh", 3, "swa?ch?h?(?: bharat)?|cleanliness|clean ?-?ups?|safai|स्वच्छ\\S*|सफाई|सफ़ाई",
    `Swachh & Swasth Bharat Sankalp organises neighbourhood clean-ups and care of shared public spaces: ${link("/activities/missions/swachh-swasth-bharat-sankalp")}`,
    `स्वच्छ एवं स्वस्थ भारत संकल्प में मोहल्लों की सफ़ाई और सार्वजनिक स्थानों की देखभाल की जाती है: ${link("/activities/missions/swachh-swasth-bharat-sankalp")}`,
    `Swachh & Swasth Bharat Sankalp mein mohallon ki safai aur public jagahon ki dekhbhal ki jaati hai: ${link("/activities/missions/swachh-swasth-bharat-sankalp")}`),
  entry("farms", 3, "(?:ngt )?farms?|farm(?:er|ing)s?|kisaa?n|kheti|organic|plantation|trees?|paudh\\S*|environment|paryavaran|फार्म|किसान|खेती|जैविक|पौध\\S*|वृक्ष\\S*|पर्यावरण",
    `For the environment we work on community plantation, clean-ups and care for the Ganga. NGT Farms works on organic and medicinal plant farming, soil health, farmer training and market links: ${link("/activities/missions/ngt-farms")}`,
    `पर्यावरण के लिए हम पौधरोपण, सफ़ाई और गंगा जी की देखभाल का काम करते हैं। एनजीटी फार्म्स जैविक व औषधीय खेती, मिट्टी की सेहत, किसानों के प्रशिक्षण और बाज़ार से जोड़ने का काम करता है: ${link("/activities/missions/ngt-farms")}`,
    `Paryavaran ke liye hum plantation, safai aur Ganga ji ki dekhbhal ka kaam karte hain. NGT Farms organic aur medicinal kheti, mitti ki sehat, kisano ki training aur market links par kaam karta hai: ${link("/activities/missions/ngt-farms")}`),
  entry("rangshala", 3, "(?:bach?cho\\S* ki )?rang ?shala|bach?ch\\S*|children|kids|painting|drawing|(?:बच्चों की )?रंगशाला|बच्च\\S*|चित्रकला|पेंटिंग",
    `Bachchon Ki Rangshala offers painting, drawing and creative workshops for children: ${link("/activities/missions/bachchon-ki-rangshala")}`,
    `बच्चों की रंगशाला में बच्चों के लिए पेंटिंग, ड्रॉइंग और रचनात्मक कार्यशालाएँ होती हैं: ${link("/activities/missions/bachchon-ki-rangshala")}`,
    `Bachchon Ki Rangshala mein bachchon ke liye painting, drawing aur creative workshops hoti hain: ${link("/activities/missions/bachchon-ki-rangshala")}`),
  entry("folk-art", 3, "folk|tribal|artists?|kala(?:kar)?|लोक ?कला|जनजातीय|आदिवासी|कलाकार\\S*|कला",
    `Our Indian Folk & Tribal Art mission supports folk and tribal artists with recognition, skills and fair opportunities: ${link("/activities/missions/indian-folk-tribal-art")}`,
    `भारतीय लोक एवं जनजातीय कला मिशन कलाकारों को पहचान, कौशल और उचित अवसर दिलाने में मदद करता है: ${link("/activities/missions/indian-folk-tribal-art")}`,
    `Indian Folk & Tribal Art mission kalakaron ko pehchaan, skills aur sahi avsar dilane mein madad karta hai: ${link("/activities/missions/indian-folk-tribal-art")}`),
  entry("acharyaji", 6, "acharya ?ji(?: online)?|pandit\\S*|pooja|puja|jyotish|astrolog\\S*|havan|(?:home|ghar) (?:par )?katha|आचार्य ?जी|पंडित\\S*|पूजा|ज्योतिष|हवन",
    `AcharyaJi Online takes enquiries for puja, sanskar, katha and jyotish services; pandits and acharyas can also register there: ${link("/activities/missions/acharyaji-online")}`,
    `आचार्यजी ऑनलाइन पर पूजा, संस्कार, कथा और ज्योतिष सेवाओं के लिए पूछताछ कर सकते हैं; पंडित और आचार्य वहीं रजिस्टर भी कर सकते हैं: ${link("/activities/missions/acharyaji-online")}`,
    `AcharyaJi Online par puja, sanskar, katha aur jyotish sewaon ke liye enquiry kar sakte hain; pandit aur acharya wahin register bhi kar sakte hain: ${link("/activities/missions/acharyaji-online")}`),
  entry("icoa", 4, "icoa|international council of ayush|आईसीओए",
    `The International Council of AYUSH (ICOA) connects AYUSH students, doctors, professionals and industry: ${link("/activities/missions/icoa")}`,
    `इंटरनेशनल काउंसिल ऑफ़ आयुष (ICOA) आयुष के विद्यार्थियों, डॉक्टरों, पेशेवरों और उद्योग को जोड़ती है: ${link("/activities/missions/icoa")}`,
    `International Council of AYUSH (ICOA) AYUSH ke students, doctors, professionals aur industry ko jodti hai: ${link("/activities/missions/icoa")}`),
  entry("yogshala-jobs", 5, "yogshala jobs?|yoga (?:teacher |trainer )?jobs?|योगशाला जॉब्स",
    `Yogshala Jobs, being developed, connects yoga and wellness professionals with employers: ${link("/activities/missions/yogshala-jobs")}`,
    `योगशाला जॉब्स (अभी बन रहा है) योग और वेलनेस पेशेवरों को नियोक्ताओं से जोड़ता है: ${link("/activities/missions/yogshala-jobs")}`,
    `Yogshala Jobs (abhi ban raha hai) yoga aur wellness professionals ko employers se jodta hai: ${link("/activities/missions/yogshala-jobs")}`),
  entry("missions", 2, "missions?|services?|sewa\\S*|activit\\S*|initiatives?|projects?|(?:trust |aap )?kya (?:kya )?(?:kaam )?kart[aei]\\S*|what do you do|मिशन|सेवा\\S*|गतिविधि\\S*|क्या (?:काम )?करत\\S*",
    `The Trust works in five areas:\n• Humanitarian: Ann Sewa (dry ration), Moksha Sewa (free last-rites help), disaster relief\n• Women's empowerment: Meri Beti Mera Abhiman\n• Health: yoga, Ayush Mitra, Arogya Mantra, clinics\n• Environment: Aviral Ganga, Swachh Bharat, plantation, NGT Farms\n• Arts: Bachchon Ki Rangshala, Folk & Tribal Art\nAsk me about any one. All missions: ${link("/activities/missions")}`,
    `ट्रस्ट पाँच क्षेत्रों में काम करता है:\n• मानव सेवा: अन्न सेवा (सूखा राशन), मोक्ष सेवा (नि:शुल्क अंतिम संस्कार सहायता), आपदा राहत\n• महिला सशक्तिकरण: मेरी बेटी मेरा अभिमान\n• स्वास्थ्य: योग, आयुष मित्र, आरोग्य मंत्र, क्लिनिक\n• पर्यावरण: अविरल गंगा, स्वच्छ भारत, पौधरोपण, एनजीटी फार्म्स\n• कला: बच्चों की रंगशाला, लोक एवं जनजातीय कला\nकिसी के बारे में भी पूछिए। सभी मिशन: ${link("/activities/missions")}`,
    `Trust paanch kshetron mein kaam karta hai:\n• Manav sewa: Ann Sewa (sookha ration), Moksha Sewa (free antim sanskar sahayata), disaster relief\n• Mahila sashaktikaran: Meri Beti Mera Abhiman\n• Health: yoga, Ayush Mitra, Arogya Mantra, clinics\n• Paryavaran: Aviral Ganga, Swachh Bharat, plantation, NGT Farms\n• Kala: Bachchon Ki Rangshala, Folk & Tribal Art\nKisi ke baare mein bhi poochhiye. Sabhi missions: ${link("/activities/missions")}`),
  entry("suggest", 4, "suggest\\S*|(?:new|naya) initiative|sujhaa?v|सुझाव",
    `You can suggest a community initiative: tell us the local need, whom it affects, the activity you propose, the location and your contact here: ${CONTACT.contactPage}`,
    `आप सामुदायिक पहल का सुझाव दे सकते हैं: स्थानीय ज़रूरत, किन लोगों पर असर है, प्रस्तावित काम, स्थान और अपना संपर्क यहाँ लिखें: ${CONTACT.contactPage}`,
    `Aap community initiative ka sujhav de sakte hain: local zaroorat, kin logon par asar hai, kya karna hai, location aur apna contact yahan likhein: ${CONTACT.contactPage}`),

  // The Trust
  entry("chairman", 4, "chair ?man|founder|vijay sharma|owner|president|trustees?|who (?:started|founded|runs)|kisne (?:shuru|banaya|start)|अध्यक्ष|चेयरमैन|संस्थापक|विजय शर्मा|किसने (?:शुरू|बनाया)",
    `The Trust's Chairman is Vijay Sharma ji. The Trust grew from his own experience of rebuilding his life with Ayurveda and Yoga during a serious illness, under the guidance of Acharya Shri Jagdish Ji Maharaj: ${link("/about")}`,
    `ट्रस्ट के चेयरमैन विजय शर्मा जी हैं। गंभीर बीमारी के समय आचार्य श्री जगदीश जी महाराज के मार्गदर्शन में आयुर्वेद और योग से जीवन फिर सँवारने के उनके अनुभव से यह ट्रस्ट बना: ${link("/about")}`,
    `Trust ke Chairman Vijay Sharma ji hain. Gambhir bimari ke samay Acharya Shri Jagdish Ji Maharaj ke margdarshan mein Ayurveda aur Yoga se jeevan phir sanwarne ke unke anubhav se yeh Trust bana: ${link("/about")}`),
  entry("about", 2, "about|namo ?gange(?: trust)?|trust|ngo|sanstha|parichay|history|नमो ?गंगे(?: ट्रस्ट)?|ट्रस्ट|संस्था|परिचय|इतिहास",
    `Namo Gange Trust is a public charitable trust, established in 2015. It works in humanitarian services, women's empowerment, health and wellness, the environment, and arts and culture: ${link("/about")}`,
    `नमो गंगे ट्रस्ट 2015 में स्थापित एक सार्वजनिक धर्मार्थ ट्रस्ट है। यह मानव सेवा, महिला सशक्तिकरण, स्वास्थ्य, पर्यावरण और कला-संस्कृति के क्षेत्र में काम करता है: ${link("/about")}`,
    `Namo Gange Trust 2015 mein sthapit ek public charitable trust hai. Yeh manav sewa, mahila sashaktikaran, health, paryavaran aur kala-sanskriti ke kshetra mein kaam karta hai: ${link("/about")}`),

  // Contact
  entry("callback", 5, "call ?-?back|call me|(?:mujhe|mujhko|hume|humko) (?:call|phone)\\S*|(?:call|phone) (?:kar\\S*|krwa\\S*|krdo) (?:mujhe|do|dijiye|dena)|baat (?:kar(?:ni|na|wa\\S*|ao)|krni|krna)|(?:talk|speak|connect)(?: me)? (?:to|with)|कॉल ?बैक|मुझे (?:कॉल|फोन|फ़ोन)|बात कर(?:नी|ना|वा\\S*|ाओ)",
    `I can ask our team to call you. Please type your 10-digit mobile number here. Or call us directly: ${OFFICE} (Trust office), ${MOKSHA} (Moksha Sewa, 24×7).`,
    `मैं टीम से कहकर आपको कॉल करवा सकती हूँ। कृपया अपना 10 अंकों का मोबाइल नंबर यहाँ लिखिए। या सीधे कॉल करें: ${OFFICE} (ट्रस्ट कार्यालय), ${MOKSHA} (मोक्ष सेवा, 24×7)।`,
    `Main team se kehkar aapko call karwa sakti hoon. Kripya apna 10 digit mobile number yahan likhiye. Ya seedhe call karein: ${OFFICE} (Trust office), ${MOKSHA} (Moksha Sewa, 24×7).`),
  entry("uk", 5, "uk|london|luton|england|united kingdom|यूके|लंदन|लूटन",
    "Moksha Sewa UK contact: Namo Gange Wellness Ltd., 6 Liddel Close, Luton, Bedfordshire, LU3 1TW, United Kingdom. Phone +44 7429 519276, email info@mokshasewa.org.",
    "मोक्ष सेवा यूके संपर्क: Namo Gange Wellness Ltd., 6 Liddel Close, Luton, Bedfordshire, LU3 1TW, United Kingdom. फ़ोन +44 7429 519276, ईमेल info@mokshasewa.org",
    "Moksha Sewa UK contact: Namo Gange Wellness Ltd., 6 Liddel Close, Luton, Bedfordshire, LU3 1TW, United Kingdom. Phone +44 7429 519276, email info@mokshasewa.org"),
  entry("vizag", 5, "vi(?:shakhapatnam|sakhapatnam|zag)|andhra(?: pradesh)?|विशाखापट्टनम|विशाखापत्तनम|आंध्र\\S*",
    "Moksha Sewa regional contact: Door No. 36-46-51, 2nd Floor, Main Road, Kancharapalem, Visakhapatnam – 530008, Andhra Pradesh. Phone +91 62814 82342, email info@mokshasewa.org.",
    "मोक्ष सेवा क्षेत्रीय संपर्क: Door No. 36-46-51, 2nd Floor, Main Road, Kancharapalem, Visakhapatnam – 530008, Andhra Pradesh. फ़ोन +91 62814 82342, ईमेल info@mokshasewa.org",
    "Moksha Sewa regional contact: Door No. 36-46-51, 2nd Floor, Main Road, Kancharapalem, Visakhapatnam – 530008, Andhra Pradesh. Phone +91 62814 82342, email info@mokshasewa.org"),
  entry("locations", 3, "locations?|branch\\S*|which (?:city|cities|state|places)|kin (?:shehr|city|jagah)\\S*|places we serve|शाखा\\S*|किन (?:शहर|जगह)\\S*",
    `The places we serve are listed here: ${link("/locations")}\nOur head office is in Mohan Nagar, Ghaziabad (Delhi NCR).`,
    `हम जिन जगहों पर सेवा देते हैं, उनकी सूची यहाँ है: ${link("/locations")}\nहमारा मुख्य कार्यालय मोहन नगर, गाज़ियाबाद (दिल्ली एनसीआर) में है।`,
    `Hum jin jagahon par sewa dete hain, unki list yahan hai: ${link("/locations")}\nHamara head office Mohan Nagar, Ghaziabad (Delhi NCR) mein hai.`),
  entry("contact", 3, "contact\\S*|phone(?: number)?|mobile number|helpline|number|email|mail id|address|pata|offices?|sampark|timings?|opening hours|whatsapp|संपर्क|सम्पर्क|फ़ोन|फोन|नंबर|ईमेल|पता|कार्यालय|ऑफिस|ऑफ़िस|समय|व्हाट्सऐप|व्हाट्सएप",
    `Trust office: ${OFFICE}, ${CONTACT.email} (Monday to Friday, 9:00 AM – 7:30 PM)\nMoksha Sewa, 24×7: ${MOKSHA} (call or WhatsApp)\nAddress: Plot No. 12/52, Site II Industrial Area, Mohan Nagar, Ghaziabad – 201007, Uttar Pradesh. Please call before visiting.\n${CONTACT.contactPage}`,
    `ट्रस्ट कार्यालय: ${OFFICE}, ${CONTACT.email} (सोमवार से शुक्रवार, सुबह 9:00 – शाम 7:30)\nमोक्ष सेवा, 24×7: ${MOKSHA} (कॉल या WhatsApp)\nपता: प्लॉट नं. 12/52, साइट II इंडस्ट्रियल एरिया, मोहन नगर, गाज़ियाबाद – 201007, उत्तर प्रदेश। आने से पहले कृपया कॉल करें।\n${CONTACT.contactPage}`,
    `Trust office: ${OFFICE}, ${CONTACT.email} (Monday se Friday, 9:00 AM – 7:30 PM)\nMoksha Sewa, 24×7: ${MOKSHA} (call ya WhatsApp)\nAddress: Plot No. 12/52, Site II Industrial Area, Mohan Nagar, Ghaziabad – 201007, Uttar Pradesh. Aane se pehle kripya call karein.\n${CONTACT.contactPage}`),
  entry("complaint", 6, "complain\\S*|grievance|shikayat|fraud|scam|शिकायत|धोखा\\S*",
    `I'm sorry about the trouble. Please write to ${CONTACT.email} or call ${OFFICE}. How complaints are handled: ${link("/grievance-redressal-policy")}`,
    `असुविधा के लिए खेद है। कृपया ${CONTACT.email} पर लिखें या ${OFFICE} पर कॉल करें। शिकायत की प्रक्रिया: ${link("/grievance-redressal-policy")}`,
    `Asuvidha ke liye khed hai. Kripya ${CONTACT.email} par likhein ya ${OFFICE} par call karein. Shikayat ki prakriya: ${link("/grievance-redressal-policy")}`),
  entry("policies", 4, "polic(?:y|ies)|privacy|terms|नीति\\S*|नियम",
    `Our policies:\nPrivacy: ${link("/privacy-policy")}\nRefunds: ${link("/refund-policy")}\nTerms: ${link("/terms")}\nUse of donations: ${link("/donation-fund-utilisation-policy")}`,
    `हमारी नीतियाँ:\nप्राइवेसी: ${link("/privacy-policy")}\nरिफंड: ${link("/refund-policy")}\nनियम: ${link("/terms")}\nदान का उपयोग: ${link("/donation-fund-utilisation-policy")}`,
    `Hamari policies:\nPrivacy: ${link("/privacy-policy")}\nRefund: ${link("/refund-policy")}\nTerms: ${link("/terms")}\nDaan ka upyog: ${link("/donation-fund-utilisation-policy")}`),
  entry("media", 3, "media|press|news|videos?|blogs?|articles?|gallery|photos?|मीडिया|समाचार|वीडियो|ब्लॉग|गैलरी|फोटो|फ़ोटो",
    `News and videos: ${link("/media-press")}\nPhotos: ${link("/gallery")}\nBlog: ${link("/blog")}`,
    `समाचार और वीडियो: ${link("/media-press")}\nफ़ोटो: ${link("/gallery")}\nब्लॉग: ${link("/blog")}`,
    `News aur videos: ${link("/media-press")}\nPhotos: ${link("/gallery")}\nBlog: ${link("/blog")}`),
  // (its words are made when asked: only the events still to come)
  entry("events", 2, "events?|expos?|programmes?|programs?|karya?kram\\S*|upcoming|कार्यक्रम\\S*|इवेंट\\S*|एक्सपो|आयोजन", "", "", ""),

  // Small talk
  entry("who", 3, "who are you|your name|kaun ho|(?:tum|aap) kaun|(?:tumhara|aapka) naam|आप कौन|तुम कौन|आपका नाम|कौन हो",
    "I'm Namo Gange Trust's assistant on this website. Ask me about our missions, events, donations, volunteering or contacts.",
    "मैं इस वेबसाइट पर नमो गंगे ट्रस्ट की सहायक हूँ। हमारे मिशन, कार्यक्रम, दान, स्वयंसेवा या संपर्क के बारे में पूछिए।",
    "Main is website par Namo Gange Trust ki sahayak hoon. Hamare missions, events, daan, volunteering ya contact ke baare mein poochhiye."),
  entry("thanks", 1, "thanks?(?: you)?|thank u|dhanya?wa?a?d|dhanyavaad|shukriya|धन्यवाद|शुक्रिया",
    "You're welcome. Is there anything else you'd like to know?", "आपका स्वागत है। क्या मैं और कोई जानकारी दूँ?", "Aapka swagat hai. Kya main aur koi jaankari doon?"),
  entry("hello", 1, "h(?:i+|ello|ey)|namaste|namaskar|good (?:morning|afternoon|evening)|kaise ho|how are you|help|madad|नमस्ते|नमस्कार|कैसे हो|कैसी हो|मदद|सहायता",
    "Namo Gange Namaskar! You can ask me about our missions, events, donations, volunteering or how to contact us.",
    "नमो गंगे नमस्कार! आप मुझसे हमारे मिशन, कार्यक्रम, दान, स्वयंसेवा या संपर्क के बारे में पूछ सकते हैं।",
    "Namo Gange Namaskar! Aap mujhse hamare missions, events, daan, volunteering ya contact ke baare mein poochh sakte hain."),
];

const tidy = (text: string) =>
  ` ${String(text || "").normalize("NFC").toLowerCase().replace(/\bse[wv]a\b/g, "sewa").replace(/[^\p{L}\p{M}\p{N}@.&-]+/gu, " ").replace(/[.-](?=\s|$)/g, "")} `.replace(/\s+/g, " ");

/** The entry a text is about: the one with the highest weight, then the one whose words cover more of it */
const bestIn = (text: string): Entry | null => {
  let best: { entry: Entry; covers: number } | null = null;
  for (const entry of ENTRIES) {
    const covers = (text.match(entry.find) || []).reduce((sum, m) => sum + m.length, 0);
    if (!covers) continue;
    if (!best || entry.weight > best.entry.weight || (entry.weight === best.entry.weight && covers > best.covers)) best = { entry, covers };
  }
  return best?.entry || null;
};

const CONNECTED = words("and|or|aur|ya|और|या|एवं|&");
// "kab hai?", "where is it", "link do": about what was asked just before
const FOLLOWS_ON = words("kab|kahan|kaha|kitn\\S*|kaise|date|when|where|how|fees?|charges?|price|link|form|regist\\S*|apply|free|iska|iske|iski|uska|uske|it|this|that|more|aur batao|details?|कब|कहाँ|कहां|कितन\\S*|कैसे|तारीख़?|फ़ीस|फीस|लिंक|फ़ॉर्म|फॉर्म|इसका|इसके|इसकी|उसका|और बताओ|रजिस्ट\\S*|आवेदन");
// …and only then: any other word ("pizza kaise banta hai") makes it a question of its own
const SMALL_WORDS = words("hai|hain|ho|hoga|hogi|ka|ki|ke|ko|se|me|mein|par|bhi|to|do|de|dijiye|dena|batao|bataiye|bata|karna|karein|kare|karu|karun|karni|hota|hoti|milega|milegi|chahiye|aur|ji|please|plz|kya|is|are|the|a|of|for|i|can|does|will|be|held|tell|me|give|send|to|what|about|last|है|हैं|होगा|होगी|का|की|के|को|से|में|पर|भी|दो|दीजिए|बताओ|बताइए|करना|करें|होता|होती|मिलेगा|चाहिए|और|जी|क्या");
const has = (re: RegExp, text: string) => text.search(re) >= 0;
const onlyFollowsOn = (text: string) => has(FOLLOWS_ON, text) && !text.replace(FOLLOWS_ON, " ").replace(SMALL_WORDS, " ").trim();

const ROMAN_HINDI = words("hai|hain|kya|kab|kahan|kaise|kaun|kitn\\S*|mujhe|mera|meri|mere|aap\\S*|hum|hume|nahi\\S*|chahiye|karna|karni|karo|kare|karein|batao|bataiye|kar|krna|krdo|ka|ki|ke|ko|se|mein|liye|wala|wali|hoon|hu|dijiye|milega|milegi");
/** The language this message is in, when its own words show it; else the chat's (`otherwise`) */
export const languageWritten = (message: string, otherwise: Lang): Lang => (/[\u0900-\u097F]/.test(message) ? "hi" : has(ROMAN_HINDI, tidy(message)) ? "hinglish" : otherwise);

const wordsOf = (entry: Entry, lang: Lang, now: Date) => {
  if (entry.id === "events") return eventList(lang, now);
  const over = entry.ends && entry.ends < today(now) ? { en: "This edition is over. ", hi: "यह आयोजन हो चुका है। ", hinglish: "Yeh event ho chuka hai. " }[lang] : "";
  return over + entry[lang];
};

/** The website's answer to this message, or null when it has none. `earlier`: the visitor's messages before it, oldest first */
export const siteAnswer = (message: string, lang: Lang, earlier: string[] = [], now = new Date()): { id: string; text: string } | null => {
  const text = tidy(message);
  const first = bestIn(text);
  // "Kab hai?" after asking about IHWE: still about IHWE
  if ((!first || first.weight <= 1) && onlyFollowsOn(text)) {
    for (const before of [...earlier].reverse().slice(0, 3)) {
      const about = bestIn(tidy(before));
      if (about && about.weight >= 3 && about.weight < 8) return { id: about.id, text: wordsOf(about, lang, now) };
    }
  }
  if (!first) return null;
  // Two things at once ("donate or volunteer"): both answers
  if (first.weight >= 3 && first.weight < 8 && has(CONNECTED, text)) {
    const second = bestIn(text.replace(first.find, " "));
    if (second && second.weight >= 3 && second.weight < 8 && second.id !== "contact") {
      return { id: `${first.id}+${second.id}`, text: `${wordsOf(first, lang, now)}\n\n${wordsOf(second, lang, now)}` };
    }
  }
  return { id: first.id, text: wordsOf(first, lang, now) };
};

/** Nothing on the website answers it */
export const noSiteAnswer = (lang: Lang) =>
  ({
    en: `I don't have an answer to that here. I can tell you about our missions, events, donations, volunteering, careers and contacts. For anything else, call ${OFFICE} or write to ${CONTACT.email}, or type "call me" and our team will call you.`,
    hi: `इसका जवाब मेरे पास नहीं है। मैं हमारे मिशन, कार्यक्रम, दान, स्वयंसेवा, करियर और संपर्क के बारे में बता सकती हूँ। बाकी बातों के लिए ${OFFICE} पर कॉल करें या ${CONTACT.email} पर लिखें, या "मुझे कॉल करें" लिखिए, हमारी टीम आपको कॉल करेगी।`,
    hinglish: `Iska jawab mere paas nahi hai. Main hamare missions, events, daan, volunteering, careers aur contact ke baare mein bata sakti hoon. Baaki baaton ke liye ${OFFICE} par call karein ya ${CONTACT.email} par likhein, ya "mujhe call karo" likhiye, hamari team aapko call karegi.`,
  })[lang];

/** Their number or email has just been saved, and no callback is being arranged */
export const contactSavedLine = (lang: Lang) =>
  ({
    en: 'Thank you, I have noted your contact details. If you want our team to call you, type "call me".',
    hi: 'धन्यवाद, मैंने आपका संपर्क नोट कर लिया है। अगर आप चाहते हैं कि टीम आपको कॉल करे तो "मुझे कॉल करें" लिखिए।',
    hinglish: 'Dhanyavaad, maine aapka contact note kar liya hai. Agar aap chahte hain ki team aapko call kare to "mujhe call karo" likhiye.',
  })[lang];

/** Details asked for on WhatsApp: the chat sends none, so they are given here */
export const noWhatsAppLine = (lang: Lang) =>
  ({
    en: `I can't send details on WhatsApp from here, but you can ask me in this chat, or call ${OFFICE}.`,
    hi: `मैं यहाँ से WhatsApp पर जानकारी नहीं भेज सकती, पर आप इसी चैट में पूछ सकते हैं, या ${OFFICE} पर कॉल कर सकते हैं।`,
    hinglish: `Main yahan se WhatsApp par details nahi bhej sakti, par aap isi chat mein poochh sakte hain, ya ${OFFICE} par call kar sakte hain.`,
  })[lang];

/* ── The callback (chat.callback): each step in fixed words; what may be said is the same as in callbackGuide ── */
export const callbackLine = (s: CallbackStep, lang: Lang): string => {
  const pick = (en: string, hi: string, hinglish: string) => ({ en, hi, hinglish })[lang];
  const ask =
    s.missing[0] === "time"
      ? pick("What time suits you for the call?", "आपको कॉल किस समय करना ठीक रहेगा?", "Aapko call kis samay karna theek rahega?")
      : s.missing[0] === "language"
        ? pick("Which language should our team speak: Hindi, English or another?", "हमारी टीम आपसे किस भाषा में बात करे: हिंदी, English या कोई और?", "Hamari team aapse kis bhasha mein baat kare: Hindi, English ya koi aur?")
        : "";
  const also = ask ? ` ${ask}` : "";
  const noted = pick("Your callback request is noted.", "आपका कॉल-बैक अनुरोध नोट हो गया है।", "Aapki call-back request note ho gayi hai.");
  const confirmed = pick("Thank you, your number is confirmed.", "धन्यवाद, आपका नंबर कन्फर्म हो गया है।", "Dhanyavaad, aapka number confirm ho gaya hai.");
  const helpline = pick(`To talk right now, call ${OFFICE}, or ${MOKSHA} (Moksha Sewa, 24×7).`, `अभी बात करने के लिए ${OFFICE} पर, या ${MOKSHA} (मोक्ष सेवा, 24×7) पर कॉल करें।`, `Abhi baat karne ke liye ${OFFICE} par, ya ${MOKSHA} (Moksha Sewa, 24×7) par call karein.`);
  const right = pick("Is all of this correct?", "क्या यह सब सही है?", "Kya yeh sab sahi hai?");
  switch (s.event) {
    case "otp_sent":
    case "otp_resent":
      return (
        pick(
          `A 6-digit OTP has been sent on WhatsApp to ${s.masked}. Please type it here; your callback is noted once the number is confirmed.`,
          `आपके नंबर ${s.masked} पर WhatsApp से 6 अंकों का OTP भेजा गया है। कृपया उसे यहाँ लिखिए; नंबर की पुष्टि होते ही आपका कॉल-बैक नोट हो जाएगा।`,
          `Aapke number ${s.masked} par WhatsApp se 6 digit ka OTP bheja gaya hai. Kripya use yahan likhiye; number confirm hote hi aapka call-back note ho jayega.`
        ) + (s.urgent ? ` ${helpline}` : "")
      );
    case "otp_waiting":
      return s.declines ? "" : pick(`Please type the 6-digit OTP sent on WhatsApp to ${s.masked} to confirm your callback.`, `कॉल-बैक की पुष्टि के लिए ${s.masked} पर WhatsApp से आया 6 अंकों का OTP यहाँ लिखिए।`, `Call-back confirm karne ke liye ${s.masked} par WhatsApp se aaya 6 digit ka OTP yahan likhiye.`);
    case "otp_piece":
      return pick(`Please type the remaining ${6 - (s.digits || 0)} digits of the OTP too.`, `कृपया OTP के बाकी ${6 - (s.digits || 0)} अंक भी लिखिए।`, `Kripya OTP ke baaki ${6 - (s.digits || 0)} digit bhi likhiye.`);
    case "otp_length":
      return pick("The OTP has 6 digits. Please check WhatsApp and type all 6.", "OTP 6 अंकों का होता है। कृपया WhatsApp देखकर पूरे 6 अंक लिखिए।", "OTP 6 digit ka hota hai. Kripya WhatsApp dekhkar poore 6 digit likhiye.");
    case "otp_wrong":
      return pick("That OTP doesn't match. Please check the latest WhatsApp message and type it again.", "यह OTP मेल नहीं खाया। कृपया WhatsApp का नया संदेश देखकर दोबारा लिखिए।", "Yeh OTP match nahi hua. Kripya WhatsApp ka naya message dekhkar dobara likhiye.");
    case "otp_failed":
      return pick('The OTP did not match, so the callback is not noted yet. Type "resend OTP" for a new one.', 'OTP मेल नहीं खाया, इसलिए कॉल-बैक अभी नोट नहीं हुआ है। नए OTP के लिए "OTP दोबारा भेजिए" लिखिए।', 'OTP match nahi hua, isliye call-back abhi note nahi hua hai. Naye OTP ke liye "OTP dobara bhejo" likhiye.');
    case "otp_declined":
      return `${pick("I understand. Without confirming the number I can't note a callback; you can type the OTP whenever you like.", "मैं समझती हूँ। नंबर की पुष्टि के बिना मैं कॉल-बैक नोट नहीं कर सकती; जब चाहें OTP यहाँ लिख दीजिए।", "Main samajhti hoon. Number confirm kiye bina main call-back note nahi kar sakti; jab chahein OTP yahan likh dijiye.")} ${helpline}`;
    case "otp_not_sent":
    case "otp_unverified":
      return `${pick("Sorry, I couldn't confirm this number on WhatsApp just now, so the callback is not noted.", "माफ़ कीजिए, अभी WhatsApp पर इस नंबर की पुष्टि नहीं हो पाई, इसलिए कॉल-बैक नोट नहीं हुआ है।", "Maaf kijiye, abhi WhatsApp par is number ki pushti nahi ho payi, isliye call-back note nahi hua hai.")} ${helpline}`;
    case "otp_verified":
      return confirmed + also;
    case "already_verified":
    case "otp_off":
      return noted + also;
    case "details":
      return ask || noted;
    case "confirm_topic":
    case "confirm_waiting":
      return right;
    case "urgent":
      return `${pick("I have sent your request to our team right away.", "मैंने आपका अनुरोध तुरंत हमारी टीम को भेज दिया है।", "Maine aapki request turant hamari team ko bhej di hai.")} ${helpline}`;
    case "done":
      if (s.after === "urgent") return callbackLine({ ...s, event: "urgent" }, lang);
      return pick("Thank you. Your callback request is registered and our team will contact you.", "धन्यवाद। आपका कॉल-बैक अनुरोध दर्ज हो गया है, हमारी टीम आपसे संपर्क करेगी।", "Dhanyavaad. Aapki call-back request darj ho gayi hai, hamari team aapse sampark karegi.");
    case "noted":
      return pick("Your callback request is already with our team.", "आपका कॉल-बैक अनुरोध पहले से हमारी टीम के पास है।", "Aapki call-back request pehle se hamari team ke paas hai.");
  }
};

/* What a message says for the callback, read without a model (chat.callback readCallbackReply). `asked`: her last message */
const ASKED_TIME = /suits you for the call|किस समय|kis samay/i;
const ASKED_LANGUAGE = /which language|किस भाषा|kis bhasha/i;
const ASKED_REVIEW = /is all of this correct|is (?:this|everything) (?:all )?(?:correct|right)|क्या यह सब सही|kya yeh sab sahi/i;
const LANGUAGES: [string, RegExp][] = [
  ["Any", words("any|koi bhi|कोई भी")],
  ["Hindi", words("hindi|हिंदी|हिन्दी")],
  ["English", words("english|angrezi|angreji|इंग्लिश|अंग्रेज़ी|अंग्रेजी")],
  ["Punjabi", words("punjabi|पंजाबी")],
  ["Bengali", words("bengali|bangla|बंगाली|बांग्ला")],
  ["Gujarati", words("gujarati|गुजराती")],
  ["Marathi", words("marathi|मराठी")],
  ["Tamil", words("tamil|तमिल")],
  ["Telugu", words("telugu|तेलुगु")],
];
const NO = words("no|nope|nahi\\S*|nahin|mat|skip|नहीं|नही|मत");
const TIME = words("\\d{1,2}(?::\\d{2})?(?: ?(?:am|pm|baje|बजे))?|subah|dopahar|shaam|sham|raat|kal|aaj|abhi|parso|kabhi bhi|any ?time|morning|afternoon|evening|night|today|tomorrow|now|सुबह|दोपहर|शाम|रात|कल|आज|अभी|परसों|कभी भी");

export const plainCallbackReply = (asked: string, message: string, waitingForOtp: boolean) => {
  const text = tidy(message).trim();
  if (waitingForOtp) {
    if (has(words("resend|dobara|again|nahi\\S* (?:aaya|mila)|not received|did ?n.?t (?:come|get)|दोबारा|नहीं (?:आया|मिला)"), text)) return { resendOtp: true };
    return has(NO, text) && text.split(" ").length <= 8 ? { declinesOtp: true } : {};
  }
  const language = LANGUAGES.find(([, find]) => has(find, text))?.[0];
  if (ASKED_REVIEW.test(asked)) return has(NO, text) && text.split(" ").length > 2 ? { otherTopic: message.trim().slice(0, 200) } : {};
  if (ASKED_LANGUAGE.test(asked)) return language ? { language } : {};
  if (ASKED_TIME.test(asked) && has(TIME, text)) return { preferredTime: message.trim().slice(0, 80), ...(language && language !== "Any" ? { language } : {}) };
  return {};
};
