import "dotenv/config";
import mongoose from "mongoose";
import MediaFeed from "../src/models/mediaFeed/mediaFeedModel.js";
import { publicFeed } from "../src/services/mediaFeedService.js";

const verdict = (note) => ({ relevant: true, tone: "positive", note, at: new Date() });
const base = { status: "published", origin: "manual", language: "en", featured: false, official: false, pinned: false, rank: 0, mediaUrl: "", thumbnail: "" };

const yt = (id, extra) => ({
  key: `social:youtube:${id}`,
  kind: "social",
  platform: "youtube",
  format: "video",
  section: "tv",
  tab: "youtube",
  mediaType: "video",
  mediaUrl: `https://www.youtube.com/watch?v=${id}`,
  url: `https://www.youtube.com/watch?v=${id}`,
  thumbnail: `https://img.youtube.com/vi/${id}/hqdefault.jpg`,
  official: true,
  ...extra,
});

const news = (key, section, extra) => ({
  key,
  kind: "news",
  platform: "news",
  format: "article",
  section,
  tab: "",
  ...extra,
});

// LinkedIn "/posts/<slug>-activity-<id>-<suffix>" URLs return an
// "Invalid post link" page in browsers, and the suffix-less form 404s.
// The canonical permalink is the URN feed-update URL, derived from the
// activity id alone (verified rendering the real post for every id here).
const li = (id, _postsUrl, extra) => ({
  key: `social:linkedin:${id}`,
  kind: "social",
  platform: "linkedin",
  format: "post",
  section: "social",
  tab: "linkedin",
  url: `https://www.linkedin.com/feed/update/urn:li:activity:${id}/`,
  ...extra,
});

const items = [
  // ---------- FEATURED ----------
  news("news:businesstoday:570005", "business", {
    featured: true,
    rank: 1,
    title: "From cremation to Shradh rituals: This Delhi startup is helping people plan their last rites and funeral arrangements in advance",
    summary: "Business Today profiles Moksha Voyage, an initiative of Namo Gange Wellness, and its pre-booking funeral packages — from cremation-day sewa to complete 13-day ritual support — along with UK-to-India repatriation assistance for NRI families.",
    url: "https://www.businesstoday.in/india/story/from-cremation-to-shradh-rituals-this-delhi-startup-is-helping-people-plan-their-last-rites-and-funeral-arrangements-in-advance-570005-2026-11-27",
    thumbnail: "https://akm-img-a-in.tosshub.com/businesstoday/images/story/202611/6b09729873955-moksha-voyage-also-caters-to-families-dealing-with-deaths-outside-india-270751240-16x9.jpg",
    brandMatches: ["moksha voyage", "moksha sewa", "namo gange"],
    publishedAt: "2026-11-27",
    aiVerdict: verdict("Verified Business Today article on Moksha Voyage pre-planning packages."),
  }),
  news("news:livemint:11795785420644", "digital", {
    featured: true,
    rank: 2,
    title: "This Delhi startup lets people plan their own funerals while alive; packages range from ₹29,999 to ₹1.5 lakh",
    summary: "Livemint reports how Moksha Voyage lets people pre-plan their last rites through Samman Sewa, Shraddha Sewa and Moksha Sankalp Sewa packages, alongside the free Moksha Sewa programme for underprivileged families led by chairman Vijay Sharma with board member Tanya Mittal.",
    url: "https://www.livemint.com/news/trends/this-delhi-startup-lets-people-plan-their-own-funerals-while-alive-packages-range-from-29-999-to-1-5-lakh-11795785420644.html",
    thumbnail: "https://www.livemint.com/lm-img/img/2026/11/27/1600x900/logo/Untitled_design_-_2026-11-27T185759.838_1795786089305_7RnF_1795786096231_iiKh_0adfd836-1ec4-48d0-84b2-aae9a718229a_Xcd7.png",
    brandMatches: ["moksha voyage", "moksha sewa", "namo gange"],
    publishedAt: "2026-11-27",
    aiVerdict: verdict("Verified Livemint article covering Moksha Voyage packages and Moksha Sewa."),
  }),
  yt("4QJbspUEsV8", {
    featured: true,
    rank: 3,
    title: "Namo Gange Trust: A Decade of Transformative Initiatives and Inspiring Journey",
    summary: "A special video presentation reflecting on the incredible journey of Namo Gange Trust over the years — celebrating its initiatives and unwavering commitment to a cleaner, greener and healthier future for all.",
    brandMatches: ["namo gange", "health & wellness", "yogshala"],
    publishedAt: "2023-06-01",
    aiVerdict: verdict("Official Namo Gange Trust YouTube video (oEmbed verified, channel @NamoGangeTrust)."),
  }),

  // ---------- TV (YouTube videos) ----------
  yt("FtkoXb0q1P8", {
    title: '5th International Health & Wellness Exhibition "The Yogshala Expo 2021" — Pragati Maidan, New Delhi',
    summary: "Highlights from the 5th International Health & Wellness Exhibition, The Yogshala Expo 2021, at Pragati Maidan, New Delhi — an international AYUSH-focused exhibition organised by Namo Gange Trust.",
    brandMatches: ["yogshala", "health & wellness", "namo gange"],
    publishedAt: "2021-08-26",
    aiVerdict: verdict("Official Namo Gange Trust YouTube video (oEmbed verified)."),
  }),
  yt("fmMzGxO3kVw", {
    title: "Enter To Win The Grand Master Of Yoga 2021 | Namo Gange Trust",
    summary: "India's international yoga talent hunt, The Grand Master of Yoga 2021, presented by Namo Gange Trust for yoga practitioners across the country.",
    brandMatches: ["namo gange", "yogshala", "health & wellness"],
    publishedAt: "2021-02-24",
    aiVerdict: verdict("Official Namo Gange Trust YouTube video (oEmbed verified)."),
  }),
  yt("0DQ71A1CnOw", {
    title: "Join us for an unforgettable experience at the 7th Health and Wellness Expo 2024!",
    summary: "Invitation film for the 7th International Health and Wellness Expo 2024 showcasing the latest trends in AYUSH, herbal, organic and wellness industries, organised by Namo Gange Trust at Pragati Maidan.",
    brandMatches: ["health & wellness", "yogshala", "namo gange"],
    publishedAt: "2024-03-16",
    aiVerdict: verdict("Official Namo Gange Trust YouTube video (oEmbed verified)."),
  }),
  yt("7On089qRGdI", {
    title: "Prof (Dr.) Bhudev C Das, PhD FNASC, FASC, FAMS, FNA & J.C. Bose National Fellow, Amity University UP — Speaker, Health & Wellness Expo 2025",
    summary: "Prof (Dr.) Bhudev C Das shares his heartfelt wishes and participation at the International Health & Wellness Expo 2025 (11–13 July, Pragati Maidan, New Delhi), organised by Namo Gange Trust.",
    brandMatches: ["health & wellness", "namo gange", "yogshala"],
    publishedAt: "2025-06-30",
    aiVerdict: verdict("Official Namo Gange Trust YouTube video; speaker invite for Expo 2025 (oEmbed verified)."),
  }),
  yt("7c8WhqU3kVw", {
    title: "How to Achieve 100% Nutrition of Millets | Namo Gange Wellness",
    summary: "Mr. Bir Suman explains how to achieve 100% nutrition from ancient grains like millets, in this Namo Gange Wellness session from the @Namogangewellness channel.",
    brandMatches: ["health & wellness", "namo gange"],
    publishedAt: "2023-07-29",
    aiVerdict: verdict("Official Namo Gange Wellness YouTube video (oEmbed verified)."),
  }),
  yt("ODz5IcGsBow", {
    title: "An Exhibition and Platform to Promote & Showcase Millets | Namo Gange Wellness",
    summary: "Indo Himalayan Expo, Haridwar — a first-of-its-kind exhibition and platform to promote and showcase millets and superfoods, presented on the official Namo Gange Wellness channel.",
    brandMatches: ["health & wellness", "namo gange"],
    publishedAt: "2023-08-07",
    aiVerdict: verdict("Official Namo Gange Wellness YouTube video (oEmbed verified)."),
  }),

  // ---------- PODCAST ----------
  {
    key: "podcast:youtube:LNQa3wxAAXw",
    kind: "social",
    platform: "podcast",
    format: "video",
    section: "podcast",
    tab: "",
    mediaType: "video",
    mediaUrl: "https://www.youtube.com/watch?v=LNQa3wxAAXw",
    url: "https://www.youtube.com/watch?v=LNQa3wxAAXw",
    thumbnail: "https://img.youtube.com/vi/LNQa3wxAAXw/hqdefault.jpg",
    official: true,
    title: "#podcast A Live Interaction With Dr Rajeev Kurele | Namo Gange Wellness",
    summary: "A live podcast interaction with Dr Rajeev Kurele (Associate Professor, Faculty of Ayurveda, Uttarakhand Ayurved University), hosted on the official Namo Gange Wellness YouTube channel.",
    brandMatches: ["health & wellness", "namo gange"],
    publishedAt: "2023-10-28",
    aiVerdict: verdict("Verified podcast-format episode on official @Namogangewellness YouTube channel (oEmbed title carries #podcast)."),
  },

  // ---------- BUSINESS ----------
  news("news:ndtvprofit:12384597", "business", {
    title: "Planning Your Own Funeral? Delhi Startup Moksha Voyage Offers Packages Worth Up To Rs 1.5 Lakh",
    summary: "NDTV Profit covers Moksha Voyage's three funeral packages — Samman Sewa (₹29,999) to Moksha Sankalp Sewa (₹1.5 lakh) — and its free Moksha Sewa services for underprivileged families.",
    url: "https://www.ndtvprofit.com/india/planning-your-own-funeral-delhi-startup-moksh-voyage-offers-packages-worth-up-to-rs-1-5-lakh-12384597",
    thumbnail: "https://c.ndtvimg.com/2026-11/tqtnxm4pi_funeral-pyre_625x300_27_November_26.jpg?im=FeatureCrop,algorithm=dnn,width=1600,height=900",
    brandMatches: ["moksha voyage", "moksha sewa", "namo gange"],
    publishedAt: "2026-11-27",
    aiVerdict: verdict("Verified NDTV Profit article on Moksha Voyage (canonical URL indexed; WAF blocks bots)."),
  }),
  news("news:inc42:last-rites-booked-in-advance", "business", {
    title: "Last Rites, Booked In Advance: India's New Funeral Business",
    summary: "Inc42 examines Delhi-based Moksh Voyage by Namo Gange Wellness Private Limited, its ₹6,000–₹1.5 lakh prepaid funeral packages, 300+ IITF registrations, and the emerging death-care category in India.",
    url: "https://inc42.com/buzz/last-rites-booked-in-advance-indias-new-funeral-business/",
    thumbnail: "https://inc42.com/cdn-cgi/image/quality=90/https://asset.inc42.com/2026/11/Funeral-Planning-Still-Life.png",
    brandMatches: ["moksha voyage", "namo gange"],
    publishedAt: "2026-11-28",
    aiVerdict: verdict("Verified Inc42 business article on the funeral pre-planning category and Moksh Voyage."),
  }),
  news("news:moneycontrol:14090164", "business", {
    title: "Planning for life after death? Delhi startup offers advance funeral packages of up to Rs 1.5 lakh",
    summary: "Moneycontrol reports on Moksh Voyage, operated by Namo Gange Wellness, attracting attention at IITF Delhi with pre-booked funeral services priced from ₹6,000 to ₹1.5 lakh.",
    url: "https://www.moneycontrol.com/news/business/startup/planning-for-life-after-death-delhi-startup-offers-advance-funeral-packages-of-up-to-rs-1-5-lakh-14090164.html",
    thumbnail: "https://images.moneycontrol.com/static-mcnews/2026/11/20261117135143_MixCollage-17-Nov-2026-07-20-PM-7390.jpg",
    brandMatches: ["moksha voyage", "namo gange"],
    publishedAt: "2026-11-27",
    aiVerdict: verdict("Verified Moneycontrol startup article on Moksha Voyage."),
  }),

  // ---------- NEWSPAPER ----------
  news("news:hindustantimes:101795757242760", "newspaper", {
    title: "Delhi startup offers people a chance to plan their funeral in advance, packages cost up to ₹1.5 lakh",
    summary: "Hindustan Times covers Moksha Voyage's pre-bookable funeral arrangements and packages, plus the free Moksha Sewa programme ensuring a dignified final farewell for every family.",
    url: "https://www.hindustantimes.com/trending/delhi-startup-offers-people-a-chance-to-plan-their-funeral-in-advance-packages-cost-up-to-1-5-lakh-101795757242760.html",
    thumbnail: "https://www.hindustantimes.com/ht-img/img/2026/11/27/1600x900/logo/pexels-tkirkgoz-11472640_1795757362020_7o7w_1795757371888_v3Lm_710fc8b2-4eba-4057-846c-c5ef73b7e787_hiN2.jpg",
    brandMatches: ["moksha voyage", "moksha sewa", "namo gange"],
    publishedAt: "2026-11-27",
    aiVerdict: verdict("Verified Hindustan Times article on Moksha Voyage and Moksha Sewa."),
  }),
  news("news:educationtimes:136238422", "newspaper", {
    title: "Delhi startup Moksha Voyage lets people pre-plan their own funeral; Packages start at ₹29,999",
    summary: "The Times of India (Education Times) explains Moksha Voyage's end-to-end last-rites services, its three sewa packages, and the free Moksha Sewa programme for economically disadvantaged families.",
    url: "https://www.educationtimes.com/learning/delhi-startup-moksha-voyage-lets-people-pre-plan-their-own-funeral-packages-start-at-29999/articleshow/136238422.cms",
    thumbnail: "https://static.toiimg.com/thumb/msid-136238570,width-1280,height-720,imgsize-309516,resizemode-6,y_pad-600/photo.jpg",
    brandMatches: ["moksha voyage", "moksha sewa", "namo gange"],
    publishedAt: "2026-11-28",
    aiVerdict: verdict("Verified TOI Education Times article on Moksha Voyage."),
  }),
  news("news:timesofindia:136213446", "newspaper", {
    title: "Indian startup lets people plan their own funeral in advance; packages start at just ₹6,000",
    summary: "The Times of India reports on the Delhi startup letting people pre-plan their own funeral, with packages starting at ₹6,000 and services covering transport to post-funeral rituals.",
    url: "https://timesofindia.indiatimes.com/etimes/trending/indian-startup-lets-people-plan-their-own-funeral-in-advance-packages-start-at-just-6000/articleshow/136213446.cms",
    thumbnail: "https://static.toiimg.com/thumb/msid-136213646,width-1280,height-720,resizemode-6,overlay-toi_sw,pt-32,y_pad-600/photo.jpg",
    brandMatches: ["moksha voyage", "namo gange"],
    publishedAt: "2026-11-28",
    aiVerdict: verdict("Verified Times of India article on Moksha Voyage pre-planning."),
  }),
  news("news:indiatoday:3047307", "newspaper", {
    title: "Four shoulders to cremation, Delhi startup's funeral packages cost up to Rs 1.5 lakh",
    summary: "India Today features Moksh Voyage by Namo Gange Wellness Private Limited — pre-bookable pallbearer, transport, priest and post-funeral ritual services shown at the India International Trade Fair.",
    url: "https://www.indiatoday.in/trending-news/story/delhi-startup-takes-funeral-planning-to-a-whole-new-level-with-pre-booking-option-3047307-2026-11-26",
    thumbnail: "https://akm-img-a-in.tosshub.com/indiatoday/images/story/202611/funeral-26051872-16x9_0.jpg?VersionId=fdXNlXkn7y1a6E9vE2aknZMXT1rYO9ib",
    brandMatches: ["moksha voyage", "namo gange"],
    publishedAt: "2026-11-26",
    aiVerdict: verdict("Verified India Today article on Moksha Voyage."),
  }),
  news("news:dailyjagran:10337882", "newspaper", {
    title: "Cremation To Shraddh: Delhi Startup's Funeral Service Sparks Debate Online; Booking Starts From Rs 6000",
    summary: "Daily Jagran reports on Moksha Voyage by Namo Gange Wellness — end-to-end Hindu last-rites arrangements from four-shoulder carriage to Asthi Visarjan and Shraddh, bookable in advance from ₹6,000.",
    url: "https://www.thedailyjagran.com/india/news/cremation-to-shraddh-delhi-startups-funeral-service-sparks-debate-online-booking-starts-from-rs-6000-10337882",
    thumbnail: "https://images.thedailyjagran.com/images/2026/11/27/template/image/Delhi-Startup-Self-Funeral-1795777936985.webp",
    brandMatches: ["moksha voyage", "namo gange"],
    publishedAt: "2026-11-27",
    aiVerdict: verdict("Verified Daily Jagran article on Moksha Voyage."),
  }),

  // ---------- DIGITAL ----------
  news("news:ndtv:12384541", "digital", {
    title: "Want To Plan Your Own Funeral? This Startup Can Help. Here's How It Works",
    summary: "NDTV walks through Moksha Voyage's five-step funeral pre-planning process — recording final wishes, choosing services, nominating a representative, reviewing quotation and updating the plan.",
    url: "https://www.ndtv.com/offbeat/a-delhi-startup-wants-you-to-plan-your-own-funeral-before-you-die-heres-how-it-work-12384541",
    thumbnail: "https://c.ndtvimg.com/2026-11/mc2j339_a-delhi-startup-wants-you-to-plan-your-own-funeral-before-you-die-heres-how-it-work_625x300_27_November_26.jpeg",
    brandMatches: ["moksha voyage", "namo gange"],
    publishedAt: "2026-11-27",
    aiVerdict: verdict("Verified NDTV article explaining Moksha Voyage pre-planning (canonical URL indexed; WAF blocks bots)."),
  }),
  news("news:news18:10442942", "digital", {
    title: "Delhi-Based Startup Lets You Plan Your Own Last Rites, Offers Funeral Packages From Rs 6,000 To Rs 1.5 Lakh",
    summary: "News18 covers Moksha Voyage by Namo Gange Wellness Private Limited — transportation, priests, cremation material and post-funeral ceremonies, with 300+ registrations reported at IITF.",
    url: "https://www.news18.com/viral/delhi-based-startup-lets-you-plan-your-own-last-rites-offers-funeral-packages-from-rs-6000-to-rs-1-5-lakh-ws-l-10442942.html",
    thumbnail: "https://images.news18.com/ibnlive/uploads/2026/11/News18-2-7-2026-11-01794aaed15c8f8c464a60a61b64e65d-1200x675.png",
    brandMatches: ["moksha voyage", "moksha sewa", "namo gange"],
    publishedAt: "2026-11-27",
    aiVerdict: verdict("Verified News18 article on Moksha Voyage; embeds the official @mokshavoyage.in Instagram post."),
  }),
  news("news:curlytales:moksh-voyage", "digital", {
    title: "An Indian Startup Lets You Pre-Book Your Own Funeral For Up To ₹1.5 Lakh",
    summary: "Curly Tales reports on the Delhi startup Moksha Voyage letting people pre-book their own funeral for up to ₹1.5 lakh, with the community initiative Moksha Sewa providing free funeral assistance.",
    url: "https://curlytales.com/india/trending/an-indian-startup-lets-you-pre-book-your-own-funeral-for-up-to-lakh/",
    thumbnail: "https://curlytales.com/wp-content/uploads/2026/11/moksh-voyage.jpg",
    brandMatches: ["moksha voyage", "moksha sewa", "namo gange"],
    publishedAt: "2026-11-29",
    aiVerdict: verdict("Verified Curly Tales article on Moksha Voyage and Moksha Sewa."),
  }),
  news("news:ndtv-india:12368953", "digital", {
    language: "hi",
    title: "जीते-जी लोग करा रहे अपनी अंतिम विदाई की बुकिंग; Moksha Voyage में चार कंधों से लेकर अस्थि विसर्जन तक की सेवाएं",
    summary: "NDTV India reports from IITF 2026 on Moksha Voyage's stall — 300+ registrations for advance last-rites arrangements by Namo Gange Wellness, including free support for destitute families through Moksha Sewa.",
    url: "https://ndtv.in/india/moksha-voyage-startup-funeral-services-iitf-2026-registration-asthi-visarjan-last-rites-hindu-package-cost-namo-gange-wellness-12368953",
    thumbnail: "https://c.ndtvimg.com/2026-11/pc1ceibs_moksha-voyage-funeral-services-last-rites-services-iitf-2026-namo-gange-wellness-asthi-visarjan_625x300_24_November_26.png?im=FeatureCrop,algorithm=dnn,width=1600,height=900",
    brandMatches: ["moksha voyage", "moksha sewa", "namo gange"],
    publishedAt: "2026-11-24",
    aiVerdict: verdict("Verified NDTV India (Hindi) report (canonical URL indexed; WAF blocks bots)."),
  }),
  {
    key: "web:mokshasewa:home",
    kind: "news",
    platform: "web",
    format: "article",
    section: "digital",
    tab: "official",
    official: true,
    title: "Moksha Sewa — Dignified Last Rites Support for Families in Need | An Initiative of Namo Gange Trust",
    summary: "Official website of Moksha Sewa, a humanitarian initiative of Namo Gange Trust providing compassionate, verified last-rites assistance for unclaimed cases, people without family support and economically weaker families across Delhi, Ghaziabad and Noida.",
    url: "https://mokshasewa.org/",
    thumbnail: "https://res.cloudinary.com/dr8mld4i0/image/upload/v1788164932/moksha-sewa/hero-images/3.png",
    brandMatches: ["moksha sewa", "namo gange"],
    publishedAt: "2026-11-21",
    aiVerdict: verdict("Verified official Moksha Sewa website (inaugurated 21 Nov 2026 per Namo Gange Trust)."),
  },
  {
    key: "web:mokshavoyage:about-us",
    kind: "news",
    platform: "web",
    format: "article",
    section: "digital",
    tab: "official",
    official: true,
    title: "About Moksha Voyage — A Dignified Farewell | Namo Gange Wellness Initiative",
    summary: "Moksha Voyage, an initiative of Namo Gange Wellness Pvt. Ltd., supports families with respectful, culturally authentic funeral and post-cremation services rooted in Hindu traditions, including UK-to-India repatriation expertise.",
    url: "https://mokshavoyage.in/about-us",
    thumbnail: "https://mokshavoyage.in/images/og-default.jpg",
    brandMatches: ["moksha voyage", "moksha sewa", "namo gange"],
    publishedAt: "2026-11-23",
    aiVerdict: verdict("Verified official Moksha Voyage about page (200 OK)."),
  },
  {
    key: "web:ihwe:about",
    kind: "news",
    platform: "web",
    format: "article",
    section: "digital",
    tab: "official",
    official: true,
    title: "About the International Health & Wellness Expo (Global Edition) | Namo Gange Wellness",
    summary: "India's premier B2B healthcare and wellness exhibition by Namo Gange Wellness Pvt. Ltd., uniting AYUSH, wellness, nutrition, medical technology and sustainable living under one integrated platform.",
    url: "https://ihwe.in/about",
    thumbnail: "",
    brandMatches: ["health & wellness", "yogshala", "namo gange"],
    publishedAt: "2026-08-21",
    aiVerdict: verdict("Verified official IHWE (Health & Wellness Expo) about page (200 OK)."),
  },

  // ---------- SOCIAL: YouTube Shorts ----------
  yt("3tBRtCLCvfY", {
    format: "short",
    section: "social",
    tab: "short",
    url: "https://www.youtube.com/shorts/3tBRtCLCvfY",
    title: "A Final Goodbye with Dignity 🙏 | Free Cremation Service by Moksha Sewa | Humanity First",
    summary: "A true act of humanity from the heart — through Moksha Sewa, Namo Gange Trust ensures everyone receives a dignified final goodbye with free cremation service.",
    brandMatches: ["moksha sewa", "namo gange", "moksha voyage"],
    publishedAt: "2026-04-01",
    aiVerdict: verdict("Official Namo Gange Trust YouTube Short (oEmbed verified, @NamoGangeTrust)."),
  }),
  yt("0GeoRY90Cv8", {
    format: "short",
    section: "social",
    tab: "short",
    url: "https://www.youtube.com/shorts/0GeoRY90Cv8",
    title: "No One Should Be Forgotten: Our Mission for Dignified Funerals",
    summary: "At Namo Gange Trust, we believe financial status should never be a barrier to a respectful final journey — the Moksha Sewa mission for dignified funerals.",
    brandMatches: ["moksha sewa", "namo gange"],
    publishedAt: "2026-02-09",
    aiVerdict: verdict("Official Namo Gange Trust YouTube Short (oEmbed verified)."),
  }),
  yt("9xGI0Rh54BI", {
    format: "short",
    section: "social",
    tab: "short",
    url: "https://www.youtube.com/shorts/9xGI0Rh54BI",
    title: "Tanya Mittal at Moksha Sewa | Seva, Sadhna & Shanti | Spirituality & Inner Peace",
    summary: "When Seva, Sadhna and Shanti come together — Tanya Mittal, board member of Moksha Sewa, at Namo Gange Trust's dignified last-rites initiative.",
    brandMatches: ["moksha sewa", "moksha voyage", "namo gange"],
    publishedAt: "2026-10-01",
    aiVerdict: verdict("Official Namo Gange Trust YouTube Short (oEmbed verified)."),
  }),

  // ---------- SOCIAL: YouTube community posts ----------
  {
    key: "social:youtube-post:UgkxyGQSvzBxZ7S_81SOiNfeGAkeR9H_ApI_",
    kind: "social",
    platform: "youtube",
    format: "post",
    section: "social",
    tab: "youtube",
    official: true,
    url: "https://www.youtube.com/post/UgkxyGQSvzBxZ7S_81SOiNfeGAkeR9H_ApI_",
    title: "Just 3 Days Left! Countdown to the 7th Edition of the International Health and Wellness Expo 2024",
    summary: "Community post from the official Namo Gange Trust YouTube channel counting down to the 7th International Health and Wellness Expo 2024 at Pragati Maidan (29–31 August 2024).",
    brandMatches: ["health & wellness", "yogshala", "namo gange"],
    publishedAt: "2024-08-26",
    aiVerdict: verdict("Verified official YouTube community post (200 OK; date derived from post text + official expo dates)."),
  },
  {
    key: "social:youtube-post:UgkxpAl11K7oA0NcMxPZbQFdEQw-pEmKzX8f",
    kind: "social",
    platform: "youtube",
    format: "post",
    section: "social",
    tab: "youtube",
    official: true,
    url: "https://www.youtube.com/post/UgkxpAl11K7oA0NcMxPZbQFdEQw-pEmKzX8f",
    title: "Just 1 day left! Get ready to explore the future of health and wellness at the 7th Edition of the International Health and Wellness Expo 2024",
    summary: "Community post from the official Namo Gange Trust YouTube channel — one day to go for the 7th International Health and Wellness Expo 2024 at Pragati Maidan, New Delhi.",
    brandMatches: ["health & wellness", "yogshala", "namo gange"],
    publishedAt: "2024-08-28",
    aiVerdict: verdict("Verified official YouTube community post (200 OK; date derived from post text + official expo dates)."),
  },

  // ---------- SOCIAL: Instagram ----------
  {
    key: "social:instagram:DfxDaYaiY5a",
    kind: "social",
    platform: "instagram",
    format: "post",
    section: "social",
    tab: "community",
    official: true,
    url: "https://www.instagram.com/p/DfxDaYaiY5a/",
    title: "Moksha Voyage (@mokshavoyage.in) on Instagram | Funeral pre-planning services",
    summary: "Official Instagram post by @mokshavoyage.in on pre-booking funeral and last-rites arrangements, featured in News18's coverage of Moksha Voyage, an initiative of Namo Gange Wellness.",
    brandMatches: ["moksha voyage", "moksha sewa", "namo gange"],
    publishedAt: "2026-11-20",
    aiVerdict: verdict("Verified official Instagram post (200 OK; embedded in News18 article)."),
  },

  // ---------- SOCIAL: LinkedIn ----------
  li("7070070369168015360", "https://www.linkedin.com/posts/namo-gange-trust_healthandwellnessexpo2023-theyogshalaexpo2023-activity-7070070369168015360-4p8p", {
    format: "video",
    mediaType: "video",
    official: true,
    title: "Journey of Namo Gange Trust — Special Video Presentation | Health & Wellness Expo 2023 / The Yogshala Expo 2023",
    thumbnail: "https://media.licdn.com/dms/image/v2/D4D05AQF-cKjv532Mug/videocover-high/videocover-high/0/1685636016861?e=2147483647&v=beta&t=PI8cOHm1uRZuYcixew-R29I7IWJcSGhestHDS29iiKQ",
    summary: "A special video presentation reflecting on the incredible journey of Namo Gange Trust over the years, celebrating its initiatives and commitment to a cleaner, greener and healthier future.",
    brandMatches: ["namo gange", "health & wellness", "yogshala"],
    publishedAt: "2023-06-01",
    aiVerdict: verdict("Verified official Namo Gange Trust LinkedIn video post (canonical URL 200 OK)."),
  }),
  li("7135164262808793088", "https://www.linkedin.com/posts/namo-gange-trust_swachhbharat-cleanindia-namogange-activity-7135164262808793088-oFcr", {
    official: true,
    title: "Swachh Bharat Sankalp: A Pledge for a Clean and Healthy India | Namo Gange Trust",
    thumbnail: "https://media.licdn.com/dms/image/v2/D4D22AQHWvc1eTCuvyQ/feedshare-image-high-res/feedshare-image-high-res/0/1701155724225?e=2147483647&v=beta&t=wx9tTFMB3dEmFS50mqULxWxG6UdzahZEtc6RaRA00NA",
    summary: "Let's join hands and make our country clean and green — Swachh Bharat Sankalp is Namo Gange Trust's mission for a cleaner, healthier and more sustainable India.",
    brandMatches: ["namo gange"],
    publishedAt: "2023-11-28",
    aiVerdict: verdict("Verified official Namo Gange Trust LinkedIn post (canonical URL 200 OK)."),
  }),
  li("7192471110284726272", "https://www.linkedin.com/posts/namo-gange-trust_ayurveda-globalhealth-holistichealing-activity-7192471110284726272-Lb4Q", {
    official: true,
    title: "Dive Into the World of Ayurveda: Elevating Global Health Through Ancient Wisdom | Namo Gange Trust",
    thumbnail: "https://media.licdn.com/dms/image/v2/D5622AQG8XW_dpGFkNw/feedshare-image-high-res/feedshare-image-high-res/0/1714818740756?e=2147483647&v=beta&t=ZSq-pHaX2Lw3Bzuf0FM9X_MsrvK2c9sG5lS7QLEfDg0",
    summary: "Explore the holistic approach to wellness that has stood the test of time — Namo Gange Trust celebrating Ayurveda's role in global health, healing, fitness and diet.",
    brandMatches: ["namo gange", "health & wellness", "yogshala"],
    publishedAt: "2024-05-04",
    aiVerdict: verdict("Verified official Namo Gange Trust LinkedIn post (canonical URL 200 OK)."),
  }),
  li("7197529704222924800", "https://www.linkedin.com/posts/namo-gange-trust_internationalyogaday-yogacamp-ayushdoda-activity-7197529704222924800-IoYU", {
    official: true,
    title: "Prelude to the 10th International Day of Yoga 2024! AYUSH Doda Hosts a Rejuvenating Yoga Camp | Namo Gange Trust",
    thumbnail: "https://media.licdn.com/dms/image/v2/D5622AQE1GoDSeFgXIA/feedshare-image-high-res/feedshare-image-high-res/0/1716024804175?e=2147483647&v=beta&t=y4hsBiPPIxxVbRXaNaQcTjj3IzyEV4BYwHRpL6AkOLk",
    summary: "AYUSH Doda hosts a rejuvenating yoga camp ahead of the 10th International Day of Yoga 2024 — join Namo Gange Trust in celebrating harmony of mind, body and spirit through yoga.",
    brandMatches: ["namo gange", "yogshala", "health & wellness"],
    publishedAt: "2024-05-18",
    aiVerdict: verdict("Verified official Namo Gange Trust LinkedIn post (canonical URL 200 OK)."),
  }),
  li("7221388805688188928", "https://www.linkedin.com/posts/namo-gange-wellness-event_healthexpo2024-wellnessjourney-exhibition-activity-7221388805688188928-VZKk", {
    language: "hi",
    official: true,
    title: "दिल्ली आयुष डायरेक्टर डॉ. योगिता मुंजाल जी ने नमो गंगे के 7th इंटरनेशनल हेल्थ ऐंड वेलनेस एक्सपो का पोस्टर लॉन्च किया",
    thumbnail: "https://media.licdn.com/dms/image/v2/D5622AQExlRVuStGnQw/feedshare-image-high-res/feedshare-image-high-res/0/1721713256199?e=2147483647&v=beta&t=B5X_uYWwT8tAQ-s1rYsVrCegjQCoxFlKV6O92MfihI8",
    summary: "Delhi AYUSH Director Dr Yogita Munjal launched the poster of Namo Gange's 7th International Health & Wellness Expo (29–31 August 2024, Pragati Maidan) and invited AYUSH colleges to the 12th Arogya Sangoshthi.",
    brandMatches: ["health & wellness", "namo gange", "yogshala"],
    publishedAt: "2024-07-23",
    aiVerdict: verdict("Verified official Namo Gange Wellness LinkedIn post (canonical URL 200 OK)."),
  }),
  li("7467806017863536640", "https://www.linkedin.com/posts/namo-gange-wellness-event_namo-gange-namaskar-proud-moment-for-the-activity-7467806017863536640-FEja", {
    official: true,
    title: "Official Poster of the 9th International Health & Wellness Expo 2026 Launched | Namo Gange Wellness",
    thumbnail: "https://media.licdn.com/dms/image/v2/D5622AQGebc0zUmKfSQ/feedshare-shrink_1280/B56Z6L5_9tJ0AM-/0/1780463698020?e=2147483647&v=beta&t=c0fj2QiyiCaAjiz8WBnARK8LENbIMNqNt4pTqbpQG1s",
    summary: "The official poster of the 9th International Health & Wellness Expo 2026 was launched by Prof (Dr) Sarita Vilas Ohole (AIIA, New Delhi) in the esteemed presence of Vijay Sharma ji, Chairman, Namo Gange Trust.",
    brandMatches: ["health & wellness", "namo gange", "yogshala"],
    publishedAt: "2026-06-03",
    aiVerdict: verdict("Verified official Namo Gange Wellness LinkedIn post (canonical URL 200 OK)."),
  }),
  li("7528051796364247040", "https://www.linkedin.com/posts/moksha-voyage_namogangetrust-vijaysharma-mokshavoyage-activity-7528051796364247040-NCPX", {
    language: "hi",
    official: true,
    title: "जिसका कोई नहीं… उसकी अंतिम विदाई का सम्मान बनेगा Namo Gange Trust | News18 Special Coverage",
    thumbnail: "https://dms.licdn.com/playlist/vid/v2/D5605AQGv3R0foJCRkg/thumbnail-with-play-button-overlay-high/B56aHkDHiuKAC0-/0/1794827388947?e=2147483647&v=beta&t=h-o-1yBNwNa19Z6oT-2mQUBb4zCdGZtUSEcDQp_LOlM",
    summary: "News18 विशेष कवरेज में Namo Gange Trust के Managing Director Vijay Sharma ने Moksha Sewa पहल के पीछे की मानवीय सोच साझा की — हर व्यक्ति को सम्मानजनक अंतिम विदाई मिले, चाहे वह बेसहारा हो।",
    brandMatches: ["namo gange", "moksha sewa", "moksha voyage"],
    publishedAt: "2026-11-16",
    aiVerdict: verdict("Verified official Moksha Voyage LinkedIn post on News18 special coverage (canonical URL 200 OK)."),
  }),
  li("7528329704861302784", "https://www.linkedin.com/posts/moksha-sewaorg_mokshavoyage-namogangetrust-rajrajeshwarguruji-activity-7528329704861302784-4DCs", {
    official: true,
    title: "Strengthening Connections Through Compassion, Culture & Purpose | Moksha Voyage & Moksha Sewa",
    thumbnail: "https://media.licdn.com/dms/image/v2/D5622AQF-Mi_4Y_L9Mw/feedshare-shrink_800/B56aHn_.QTIoAg-/0/1794893669722?e=2147483647&v=beta&t=oDSX1cy3jhorrZcucADA4O2ZvMAWaWw7aXGE-JhlHnA",
    summary: "Moksha Voyage interacted with H.H. Shri Rajrajeshwar Guruji of International Siddhashram Shakti Centre, Harrow (UK), introducing its mission of compassionate cremation assistance for NRI families.",
    brandMatches: ["moksha voyage", "moksha sewa", "namo gange"],
    publishedAt: "2026-11-17",
    aiVerdict: verdict("Verified official Moksha Sewa LinkedIn post (canonical URL 200 OK)."),
  }),
  li("7529471993969311744", "https://www.linkedin.com/posts/moksha-voyage_mokshasewa-namogangetrust-rajrajeshwarguruji-activity-7529471993969311744-9EZ-", {
    official: true,
    title: "Spiritual Inspiration Meets Humanitarian Action | A Special Message from H.H. Shri Rajrajeshwar Guruji in Support of Moksha Sewa",
    thumbnail: "https://dms.licdn.com/playlist/vid/v2/D5605AQHf5gLbHBpCkw/thumbnail-with-play-button-overlay-high/B56aH4O0vMG0C0-/0/1795166001616?e=2147483647&v=beta&t=RHU2BK0Ul1T_scNqJraNrXg29jpA2yVAzbcHM1Z7HVg",
    summary: "A special message from H.H. Shri Rajrajeshwar Guruji in support of Moksha Sewa, a humanitarian initiative of Namo Gange Trust dedicated to dignified cremation for unclaimed individuals and disadvantaged families.",
    brandMatches: ["moksha sewa", "namo gange", "moksha voyage"],
    publishedAt: "2026-11-20",
    aiVerdict: verdict("Verified official Moksha Voyage LinkedIn post (canonical URL 200 OK)."),
  }),
  li("7530560782619639808", "https://www.linkedin.com/posts/moksha-voyage_mokshavoyage-namogangetrust-rajrajeshwarguruji-activity-7530560782619639808-nNU2", {
    official: true,
    title: "A Divine Blessing. A Meaningful Beginning. A Commitment to Humanity. | Grand Launch of Moksha Voyage",
    thumbnail: "https://dms.licdn.com/playlist/vid/v2/D5605AQGsdGKAr-sEuQ/thumbnail-with-play-button-overlay-high/B56aIHtFbyHgC4-/0/1795425591561?e=2147483647&v=beta&t=u5X6atz1s0oxBRJwFhp89W9g-YBbtJaDMXxfE66ORWU",
    summary: "The Grand Launch of Moksha Voyage, a compassionate initiative by Namo Gange Trust, graced by H.H. Shri Rajrajeshwar Guruji, Founder, International Siddhashram Shakti Centre, Harrow (UK).",
    brandMatches: ["moksha voyage", "namo gange"],
    publishedAt: "2026-11-23",
    aiVerdict: verdict("Verified official Moksha Voyage LinkedIn post (canonical URL 200 OK)."),
  }),
  li("7531594713943064577", "https://www.linkedin.com/posts/india-startup-stories_mokshvoyage-indianstartups-funeralservices-activity-7531594713943064577-XQz1", {
    official: false,
    title: "Delhi-based Moksh Voyage offers pre-booked funeral services with packages up to ₹1.5 lakh | India Startup Stories",
    thumbnail: "https://media.licdn.com/dms/image/v2/D5622AQHazRQZu3cpCA/feedshare-shrink_800/B56aIWZe9qJsAs-/0/1795672109173?e=2147483647&v=beta&t=ych_MUqSTzouevJbdUTH6Hk0FWlr4TpqG0j_6rTRsRM",
    summary: "India Startup Stories highlights Moksh Voyage's showcase at India International Trade Fair 2026, where 300+ people registered for funeral arrangements including planning their own last rites while alive.",
    brandMatches: ["moksha voyage", "namo gange"],
    publishedAt: "2026-11-26",
    aiVerdict: verdict("Verified third-party India Startup Stories LinkedIn post (canonical URL 200 OK), positive press-style coverage."),
  }),
  li("7532339892216029184", "https://www.linkedin.com/posts/moksha-voyage_activity-7532339892216029184-b1Jm", {
    official: true,
    title: "Moksha Voyage Featured on News18 Delhi NCR – A Meaningful Milestone in Our Journey of Service",
    summary: "Moksha Voyage, an initiative by Namo Gange Trust, received media coverage from News18 Delhi NCR for its professionally coordinated funeral, cremation and Hindu last-rites services for NRI families.",
    brandMatches: ["moksha voyage", "namo gange", "moksha sewa"],
    publishedAt: "2026-11-28",
    aiVerdict: verdict("Verified official Moksha Voyage LinkedIn post (canonical URL 200 OK)."),
  }),
  li("7533088449415913472", "https://www.linkedin.com/posts/rishav-singh-a51a29259_mokshavoyage-newsnation-namogangetrust-activity-7533088449415913472-yJsZ", {
    language: "hi",
    official: true,
    title: "जब एक मानवीय पहल बनी राष्ट्रीय संवाद का हिस्सा — Moksha Voyage Featured on News Nation",
    thumbnail: "https://dms.licdn.com/playlist/vid/v2/D5605AQG8cIIuVA37Rw/thumbnail-with-play-button-overlay-high/B56aIrn3ZaHwC4-/0/1796028206924?e=2147483647&v=beta&t=kIsNj969WQBHHYQBpu0B8Gp9-Xoo_Kr2ne0KszgNo5A",
    summary: "राष्ट्रीय समाचार चैनल News Nation ने Moksha Voyage की पहल को विशेष रिपोर्ट में स्थान दिया — अंतिम संस्कार की पूर्व-योजना, डिजिटल सुविधाओं और सम्मानजनक अंतिम विदाई का महत्व।",
    brandMatches: ["moksha voyage", "namo gange"],
    publishedAt: "2026-11-30",
    aiVerdict: verdict("Verified Namo Gange Trust social team's LinkedIn post on News Nation feature (canonical URL 200 OK)."),
  }),

];

// Usage: node scripts/seedMediaFeed.js [--apply]
// Adds only the items this server does not have yet. An item that staff edited, hid or archived in the
// admin panel is never changed, so the seed can be run again safely.
const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--apply")) throw new Error("Usage: node scripts/seedMediaFeed.js [--apply]");
if (!process.env.MONGO_URL) throw new Error("Missing MONGO_URL in the server environment.");

await mongoose.connect(process.env.MONGO_URL);

const stored = new Set(await MediaFeed.distinct("key", { key: { $in: items.map((item) => item.key) } }));
const missing = items.filter((item) => !stored.has(item.key));
console.log(`Already present and left as they are: ${stored.size}. New: ${missing.length}.`);
if (!args.includes("--apply")) {
  console.log("DRY RUN complete. Nothing was written. Run with --apply to add the new items.");
  await mongoose.disconnect();
  process.exit();
}
for (const item of missing) {
  await MediaFeed.updateOne({ key: item.key }, { $setOnInsert: { ...base, ...item } }, { upsert: true });
}
console.log(`Added ${missing.length} items.`);

const { items: published, groups } = await publicFeed();
console.log(`Published items: ${published.length}`);
for (const [section, group] of Object.entries(groups)) {
  console.log(`  ${section}: ${group.length}`);
}

await mongoose.disconnect();
process.exit(0);