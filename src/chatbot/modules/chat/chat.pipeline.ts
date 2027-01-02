import { traceStep } from "./chat.trace.ts";
import type { IncomingMessage, Server } from "http";
import { endpointingMs, generalLimit, offTopicBlockSettings, separateVoicesOn } from "../chatbot/chatbot.runtime.ts";
import { dateFacts, festivalFacts } from "./chat.calendar.ts";
import type { Duplex } from "stream";
import { randomUUID } from "crypto";
import WebSocket, { WebSocketServer, type RawData } from "ws";
import type { ChatCompletionMessageParam, ChatCompletionTool, ChatCompletionUserMessageParam } from "openai/resources/chat/completions";
import { env } from "../../config/env.ts";
import { logger } from "../../utils/logger.ts";
import { getOpenAI } from "../chatbot/chatbot.service.ts";
import { callNowNote, callTimeLeft, claimPipelineCall, isRealName, releasePipelineCall, TOOLS } from "./chat.call.ts";
import { forSpeech, forVoice, inGurmukhi, joinPhones, streamSpeechPieces, synthesize, transcribeWithSarvam, wavOf } from "./chat.voice.ts";
import { fromCompletion, recordUsage } from "./chat.usage.ts";
import { aboutOurSubjects, CASUAL_FAREWELL, CONTACT, fillName, NAME_GAP, namePattern, NO_NAME_THIS_TIME, ourNames, ourSubjectNote, withoutDifferentLine } from "./chat.prompt.ts";
import { embedQuery, endingFor, getSettings as getTrainingSettings } from "./chat.training.ts";
import { emotionsFor, haveEmotions, loadIndex as loadEmotions } from "./chat.emotions.ts";
import { answerIn, canMatchMeaning, findApprovedAnswer } from "../chatbot/chatbot.answers.ts";
import { updateMemory } from "./chat.memory.ts";
import { ABUSE_CALL_CLOSING, addStrike, blockChatFor, blockNow, CLOSING_SAID, FINAL_WARNING, isApology, isDistress, reallyAbusive, SERIOUS_SAID, STRIKES_TO_BLOCK, WARNING_SAID, warningsIn } from "./chat.abuse.ts";
import { isObscene, OBSCENE_CALL_CLOSING, OBSCENE_CLOSING, obsceneLanguage } from "./chat.obscene.ts";
import { isBotName, nameByModel } from "./chat.names.ts";
import {
  countedAs,
  generalNote,
  isGeneralQuestion,
  isNonsense,
  leakIn,
  nonsenseLine,
  noteOffTopic,
  offTopicBlockLine,
  offTopicKind,
  offTopicLimitLine,
  offTopicLine,
  offTopicReply,
  offTopicSoFar,
  offTopicStep,
  romanceIn,
  saysGeneralLines,
  type OffTopicKind,
  type OffTopicStep,
} from "./chat.offtopic.ts";
import Chat from "../../models/chat/Chat.model.ts";
import { VisitorVoice } from "./chat.speakers.ts";
import { DIALECT_STYLE, goodbyeIn } from "./chat.turns.ts";
import { aiOutage, noteAiDown, noteAiUp } from "./chat.health.ts";
import { askedAnythingElse, askedLanguage, ASKS_OTP, asksForNumber, digitsAwaited, digitsSaid, spokenLanguage, isBareNo, isCheckingIn, isFakeNumber, isListeningWord, notAName, numberPieces, numberProblem, numberSoFar, soundsUnfinished, toDevanagariLetters, saysNumber, waitingRequest, withDigits, wrongNumberWords } from "./chat.turns.ts";

/*
 * Ganga's spoken call as a pipeline: Deepgram hears, OpenAI thinks, ElevenLabs (or Sarvam) speaks (CALL_ENGINE=pipeline).
 *
 * The browser opens a WebSocket here with the one-time token from POST /api/chat/call and streams the mic as 16 kHz
 * 16-bit PCM. Deepgram (live, Nova-3) writes it down; when the visitor stops, the conversation goes to OpenAI, whose
 * whole reply is read in one take and sent back as binary messages (her short line as an MP3, the reply as small WAV
 * pieces while it is still being made).
 *
 * The JSON events are the ones the website already handles for an OpenAI Realtime call (conversation.item.added,
 * ...input_audio_transcription.completed, response.output_audio_transcript.delta / done, response.done with the tools
 * Ganga asked for), so the chat window treats both kinds of call the same. Its own extras:
 *   browser → here: pipeline.say { text } (a fixed line, the greeting), pipeline.playback { playing },
 *                   pipeline.resume (the visitor took the call off hold: she carries on where they were),
 *                   pipeline.hold { on } (the Hold button: she stops, and says nothing until it is off again)
 *   here → browser: pipeline.interrupt (the visitor talked over Ganga: stop her voice now),
 *                   pipeline.heard { item_id, text } (what the visitor has said so far, while they speak),
 *                   pipeline.part { item_id, part, audio } (the next binary message starts part `part` of that reply,
 *                   her short line or the reply; its transcript delta carries the same `part`, and is shown when that
 *                   sound starts playing)
 */

const PATHS = new Set(["/api/chat/call/ws", "/api/v1/chat/call/ws"]);
const MAX_REPLY_TOKENS = 400;
const KEEP_ALIVE_MS = 4000; // Deepgram closes a stream that has had no audio for about 10 seconds
const STT_RETRIES = 3;
const RECORDED_SECONDS = 60;
const MAX_SENTENCE_SECONDS = 29; // Sarvam writes down at most 30 seconds at a time
const MIN_SOUND_BYTES = 16000; // half a second
const SARVAM_STT_TIMEOUT_MS = 3000;

/* Like a person on the phone: a short line when her answer takes a moment to start, fitting what the visitor said (to a
   question "अच्छा, बताती हूँ।", otherwise "जी, समझ गई।"; nothing after news of a death, where her answer starts with
   condolence), and a line of looking it up when she searches. Never one of the last two she used (as in Design House's
   calling agent). The Hindi ones are made once, ahead of time, so they play at once.
   It is said before her answer is known, so it never promises one: no "जी, बिल्कुल।" (19 Nov 2026: "जी, बिल्कुल। नदी,
   नाला… गंगा जी के स्नान जैसा नहीं माना जाता।" — a yes before a no). */
const FILLERS: Record<"hi" | "pa" | "en", { ask: string[]; tell: string[] }> = {
  hi: {
    // (no "अच्छा।" / "अच्छा जी।": said alone before her answer it sounded careless, 2 Dec 2026 — "जी" is the polite one)
    ask: ["जी, बताती हूँ।", "जी, अभी बताती हूँ।", "हम्म, एक सेकंड।", "जी, देखती हूँ।", "ठीक है, बताती हूँ।"],
    tell: ["जी।", "जी, समझ गई।", "हम्म, ठीक है।", "जी, ठीक है।"],
  },
  pa: { ask: ["ਅੱਛਾ, ਦੱਸਦੀ ਹਾਂ।", "ਜੀ, ਹੁਣੇ ਦੱਸਦੀ ਹਾਂ।", "ਹਾਂ ਜੀ, ਇੱਕ ਸੈਕਿੰਡ।"], tell: ["ਅੱਛਾ ਜੀ।", "ਜੀ, ਸਮਝ ਗਈ।", "ਜੀ।"] },
  en: { ask: ["Sure, let me tell you.", "Okay, one second.", "Right, let me see."], tell: ["Okay.", "I see.", "Alright."] },
};
const CHECKING: Record<"hi" | "en", string[]> = {
  hi: ["एक मिनट, मैं देख लेती हूँ।", "रुकिए, मैं अभी चेक करती हूँ।", "जी, ज़रा देख लेती हूँ।", "एक सेकंड, मैं जानकारी देख रही हूँ।"],
  en: ["One moment, let me check.", "Let me just look that up.", "Give me a second, I'll check."],
};
// Her short lines: said alone before the answer was cut off, they don't count as an answer (see addTurn)
/* Her offer of the call now (Ganga's manual, Module 07: "…तो मैं अभी फ़ोन पर आपकी बात उनसे करवा देती हूँ…"), and their
   yes to it ("हाँ मेरी बात कराओ अभी", "जी करवा दीजिए", "ok") — never with a no in it ("अभी नहीं", "बाद में") */
// (in her own words too: "main abhi team ke officer se aapki baat karwa sakti hoon", 28 Nov 2026 — not a call back)
const NOW_OFFER =
  /(?:अभी|abhi|right\s*now|\bnow\b).{0,80}(?:करवा|करा\s*(?:दूँ|दूं|देती|सकती)|जुड़वा|जोड़\s*(?:दूँ|दूं|देती|सकती)|karwa|krwa|judwa|jod\s*(?:doon|du|deti|sakti)|connect\s+you)|(?:अधिकारी|officer|सीनियर|senior).{0,40}(?:बात|baat).{0,15}(?:करवा|karwa|krwa)|connect\s+you.{0,80}right\s*now/iu;
const CALL_BACK_WORDS = /कॉल-?\s*बैक|call\s*-?\s*back/iu;
// (her offer with the call back as the other choice, 30 Nov 2026: "…अभी … करवा दूँ, या आपका कॉल-बैक दर्ज कर दूँ…")
const CALL_BACK_TOO = /(?:या|\bya\b|\bor\b).{0,40}(?:कॉल-?\s*बैक|call\s*-?\s*back)/iu;
/* …and the same choice in her own words (12 Dec 2026: "जी, अभी बात कर दूँ, या कॉल-बैक दर्ज कर दूँ?", "क्या आप अभी बात
   करना चाहते हैं, या बाद में कॉल-बैक ठीक रहेगा?" weren't taken as the offer, so "हाँ करवा दो" / "अभी अभी करवा दो" went
   to the model, which asked what it was about and listed the services again) */
const NOW_OR_CALL_BACK = /(?:अभी|abhi|right\s*now|\bnow\b).{0,80}(?:या|\bya\b|\bor\b).{0,60}(?:कॉल-?\s*बैक|call\s*-?\s*back)/iu;
const offersCallNow = (line: unknown) =>
  typeof line === "string" && ((NOW_OFFER.test(line) && (!CALL_BACK_WORDS.test(line) || CALL_BACK_TOO.test(line))) || NOW_OR_CALL_BACK.test(line));
// Their choice to that two-way offer: the call now ("अभी", "अभी बात करवा दो", "पहला वाला"), or the call back ("कॉल बैक",
// "बाद में") — "कॉल बैक कर दो" has "कर दो" in it, never a yes to the call now
const CHOSE_NOW = /अभी|\babhi\b|\babi\b|\bnow\b|तुरंत|turant|इसी\s*वक़?्?त|isi\s*wa?qt|करवा|कराओ|karwa|karao|krwa|बात\s*करा|baat\s*kara|पहला|pehla|connect/iu;
const CHOSE_CALL_BACK = /कॉल-?\s*बैक|call\s*-?\s*back|बाद\s*में|baad\s*m|later|\bkal\b|(?<![\p{L}\p{M}])कल(?![\p{L}\p{M}])/iu;
// ("कॉल बैक नहीं चाहिए": not a call back; "अभी नहीं": not the call now)
const REFUSES_CALL_BACK = /(?:कॉल-?\s*बैक|call\s*-?\s*back)\s*(?:\S+\s+){0,2}(?:नहीं|नही|मत|nahi|nhi|not|no)(?![\p{L}\p{M}])/iu;
const NOT_NOW = /अभी\s*(?:नहीं|नही|मत)|abhi\s*(?:nahi|nhi|mat)|not\s*now/iu;
const wantsCallBackIn = (words: string) =>
  CHOSE_CALL_BACK.test(words) &&
  !REFUSES_CALL_BACK.test(words) &&
  (NOT_NOW.test(words) || !CHOSE_NOW.test(words.replace(new RegExp(CHOSE_CALL_BACK.source, "giu"), "")));
const WHICH_ONE =
  'THEY SAID ONLY YES TO YOUR CHOICE (the call now, or the call back): it does not choose. Ask once, short: "जी, अभी बात करवा दूँ, या कॉल-बैक दर्ज कर दूँ?" — call no tool yet.';
const CHOSE_CALL_BACK_NOTE =
  "THEY CHOSE THE CALL BACK (not the call now): arrange it — the call back steps (their number, then request_callback). Never offer the call now again in this call.";
const ASKED_CALL_BACK =
  "THEY ASKED FOR A CALL BACK THEMSELVES: that is their choice — arrange it (the call back steps: their number, then request_callback), never the call now offer instead of it.";
// (not "अभी" alone: "अभी कुछ और पूछना है" isn't a yes)
const CALL_YES =
  /^(?:हाँ|हां|हा|जी|ठीक|सही|बिल्कुल|बिलकुल|ज़रूर|जरूर|ओके|haan|han|ha|ji|jee|yes|yeah|yep|ok|okay|theek|thik|sure)(?![\p{L}\p{M}])|करवा|कराओ|कराइए|कराइये|करा\s*दो|करा\s*दीजिए|बात\s*करा|कर\s*(?:दो|दीजिए|दीजिये|दें)(?![\p{L}\p{M}])|karwa|karao|krwa|kar\s*(?:do|dijiye|de)\b|connect|please|प्लीज़|प्लीज/iu;
/* Their own words asking to talk to someone now (a senior, an officer, a person) or to be called (28 Nov 2026: talk
   overheard in the room — "एक मिनट मैं कर लूं बात इससे? कर लो।" — was taken for that, and a call they never asked for
   was placed). Without these, their yes to her offer, or a call now under way, she has no call_me_now to call. */
const ASKS_FOR_PERSON =
  /अधिकारी|सीनियर|senior|officer|manager|मैनेजर|इंसान|human|real\s*person|किसी\s*(?:और\s*)?से\s*बात|टीम\s*से\s*बात|team\s*se\s*baat|बात\s*(?:करा|करवा)|baat\s*(?:kara|karwa|krwa)|(?:कॉल|call|फ़ोन|फोन|phone)\s*(?:मिला|mila)|(?:मुझे|mujhe|mujhko)\s*(?:अभी\s*|abhi\s*)?(?:कॉल|call|फ़ोन|फोन|phone)|(?:कॉल|call|फ़ोन|फोन|phone)\s*(?:करो|कीजिए|कीजिये|कर\s*दो|कर\s*दीजिए|karo|kijiye|kar\s*do|kar\s*dijiye|me\b|now)/iu;
/** call_me_now in her last few turns: a call now under way (its number, its OTP) */
const callNowUnderWay = (history: ChatCompletionMessageParam[]) =>
  history
    .slice(-8)
    .some((m) => m.role === "assistant" && (m.tool_calls || []).some((c) => (c as { function?: { name?: string } }).function?.name === "call_me_now"));
const CALL_NO = /नहीं|नही|मत(?![\p{L}\p{M}])|रहने\s*दो|बाद\s*में|\bnahi\b|\bnahin\b|\bnhi\b|\bno\b|\bmat\b|later|baad/iu;
// Their yes to her offer, just made: call_me_now is the reply (the offer was said again instead, 27 Nov 2026)
const CALL_NOW_YES =
  'THEY HAVE JUST SAID YES TO YOUR OFFER OF THE CALL NOW (your last line). If what they want to talk about is known from the conversation (a service, a booking, a death, anything), call call_me_now now — no arguments, unless they said a mobile number in these words (then phone). Only if it isn\'t known at all, ask once, short, with no tool: "जी, ज़रूर। बस इतना बता दीजिए, किसी खास सेवा के बारे में बात करनी है, या सभी सेवाओं के बारे में?" Never say the offer again: call_me_now\'s answer tells you what to say next.';
/* They chose the call now earlier in this call and call_me_now hasn't been called yet (12 Dec 2026: "सर्विस से रिलेटेड
   पूछना है, कॉल मिलाओ" got the call back's number question, and after their number "किस सेवा के बारे में…" again) */
const CALL_NOW_CHOSEN =
  'THEY HAVE ALREADY CHOSEN THE CALL NOW in this call (above). Whatever they have said about the topic is enough — one service, "सर्विस के बारे में", "सब कुछ", anything: never ask what it is about or which service again, and never list the services. Call call_me_now now, with no arguments, and say what its "next" tells you; if they said a mobile number in these words, say it back first ("आपका नंबर … है, सही है?") with no tool.';
const CALL_NOW_NUMBER = (phone: string) =>
  `THEY CHOSE THE CALL NOW AND HAVE JUST SAID YES TO THEIR NUMBER ${phone}, read back to them. Call call_me_now with phone "${phone}" now (it sends the WhatsApp OTP) — no question first (not what it is about, not which service), never request_callback. Then say what its "next" tells you.`;
// Their no to it ("No thanks", "अभी नहीं"): not offered again in this call (28 Nov 2026: offered twice more after "No thanks")
const CALL_NOW_DECLINED =
  "THEY HAVE SAID NO TO THE CALL NOW in this call: never offer it again, never say \"हमारे वरिष्ठ अधिकारी इस समय उपलब्ध हैं\" or that you can connect them with an officer. To their no, answer kindly (\"जी, कोई बात नहीं।\") and carry on helping. Only if they themselves ask later to talk to someone, call call_me_now.";
// Offered already in this call: not again
const CALL_NOW_OFFERED =
  "YOU HAVE ALREADY OFFERED THE CALL NOW IN THIS CALL (above): never say that offer line again. If they say yes or want to talk to someone now (\"हाँ\", \"जी\", \"करवाओ\", \"अभी बात कराओ\"), call call_me_now at once; if they said no, don't offer it again.";
// The call now was tried in this call and couldn't be placed: over the CALL NOW rule in her instructions
const CALL_NOW_OFF =
  'THE CALL NOW IS NOT POSSIBLE ANY MORE IN THIS CALL: it was just tried and could not be placed (it is in the conversation above). Never offer it again, never say "हमारे वरिष्ठ अधिकारी इस समय उपलब्ध हैं", and never call call_me_now again, even if they say yes or ask for it. If they want to talk to someone now, give our 24×7 helpline (in the rules above), kindly, in one line; for anything else carry on helping as usual.';
/** A sentence as compared with the others in her reply: without a "जी," / "अच्छा जी।" in front, spaces or marks */
const sameSentence = (text: string) =>
  text
    .replace(/^\s*(?:जी|अच्छा(?:\s+जी)?|ठीक\s+है|ok|okay)[,।.!]?\s*/iu, "")
    .replace(/[\s।.,!?"“”'’]+/gu, "")
    .toLowerCase();
const SHORT_LINES = new Set([...Object.values(FILLERS).flatMap((lines) => [...lines.ask, ...lines.tell]), ...CHECKING.hi, ...CHECKING.en]);

/* The visitor paused mid-sentence ("…वंश चौधरी ने", a number read out in groups): she waits this much longer for the rest
   before answering (new words cancel the wait; see soundsUnfinished in chat.turns) */
const UNFINISHED_WAIT_MS = 1500;
const NUMBER_WAIT_MS = 2500;
/* She asked for an OTP (6 digits) or their mobile number (10) and fewer have come: a pause between the halves ("234",
   two seconds, "567") isn't the end of their answer. Held this long for the rest, so it goes into the chat (and to Sarvam)
   as one message, not "234" alone (2 Dec 2026) */
const DIGITS_WAIT_MS = 5000;
// Their words come again with nothing from her in between: one turn with what they said before, if this close to it
const JOIN_WITHIN_MS = 15000;
// A line of hers that ends asking their name ("आपको किस नाम से संबोधित करूँ?", "May I know your name?")
const ASKS_NAME = /(?:नाम|\bname\b)[^।.!?]*[?？]\s*$/iu;
/* No new words for this long and their turn is over, whatever Deepgram has said: its own end of turn (speech_final,
   UtteranceEnd) came 5–6 s after a one-word answer such as their name ("चारू।" ended 6.5 s after it was said, 18 Nov).
   Deepgram is then asked for its final words at once (Finalize), and waited for at most FINALIZE_WAIT_MS. */
const QUIET_END_MS = 1200;
const FINALIZE_WAIT_MS = 700;
/* …and after their answer to the website's question for their name, once their voice has really stopped for this long
   (checked every NAME_CHECK_EVERY_MS). Deepgram's words come in bursts, ~1.5 s apart while they speak, so a gap in them
   isn't a gap in their voice: waiting on its words cut "रश्मि … नाम से" and "चारू … सारस्वत" in two, and she answered half
   (18 Nov). The sound itself tells: the website sends only their voice, silence otherwise. */
const NAME_SILENCE_MS = 350;
const NAME_CHECK_EVERY_MS = 100;
/** How loud the speech in a piece of 16-bit PCM is (0–1): the rms of its 20 ms frames, the loudest tenth of them (so the
    pauses in it don't count) */
const speechLevel = (pcm: Buffer) => {
  const frame = 640; // 20 ms at 16 kHz, 16-bit
  const levels: number[] = [];
  for (let at = 0; at + frame <= pcm.length; at += frame) {
    let sum = 0;
    for (let i = at; i < at + frame; i += 2) {
      const v = pcm.readInt16LE(i) / 32768;
      sum += v * v;
    }
    levels.push(Math.sqrt(sum / (frame / 2)));
  }
  if (!levels.length) return 0;
  levels.sort((a, b) => a - b);
  return levels[Math.floor(levels.length * 0.9)] || levels[levels.length - 1];
};
// Background sound may be a little longer than a word or two (a TV sentence); a caller's longer turn is always theirs
const MOST_BACKGROUND_WORDS = 8;
// Their voice in a piece of sound (rms, 0–1): it comes turned up to ~0.12, silence and the room near 0
const VOICE_LEVEL = 0.02;
/** How loud a piece of 16-bit PCM is (rms, 0–1), from every 4th sample */
const levelOf = (pcm: Buffer) => {
  let sum = 0;
  let n = 0;
  for (let i = 0; i + 1 < pcm.length; i += 8) {
    const v = pcm.readInt16LE(i) / 32768;
    sum += v * v;
    n++;
  }
  return n ? Math.sqrt(sum / n) : 0;
};
// A word or two in a language other than Hindi or English isn't enough to switch to it (a name heard as Gujarati)
const FEWEST_WORDS_FOR_A_LANGUAGE = 3;
// "Hello?" in the middle of the call: they are checking she is there (she had gone quiet), not starting a conversation
// Only "no" when she hadn't asked whether they need anything else (see notGoodbye in respond)
/* Ganga's Module 31: the call's time (admin → Chatbot Settings) is almost up. A real need or a genuine enquiry gets more
   time (extend_call, offered only now); casual talk a polite close. Told with every reply in its last minutes. */
const TIME_NOTE_SECONDS = 180;
const TIME_ALMOST_UP = (seconds: number) => {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return `THE CALL'S TIME IS ALMOST UP (about ${minutes} minute${minutes > 1 ? "s" : ""} left; Ganga's Module 31). Never mention time, limits or cost to them. Decide by what this conversation is about:
- A real need going on (a death or grief, distress or safety, an urgent arrangement, a complaint, money trouble or Moksha Sewa, a booking), or a genuine enquiry about our services still going on: call extend_call in this reply (the need in a few words) and carry on helping as before.
- Only casual talk or general questions: don't extend. If you haven't yet, ask once whether anything important remains ("अच्छा {name} जी, उम्मीद है हमारी बातचीत उपयोगी रही। नमो गंगे ट्रस्ट से जुड़ी कोई जरूरी बात बाकी है तो बता दीजिएगा।"); if nothing does, the natural farewell ("अच्छा जी, फिर कभी बात करेंगे। जब भी नमो गंगे ट्रस्ट से जुड़ी सहायता चाहिए, बेझिझक संपर्क कीजिएगा। अपना ख्याल रखिएगा। नमो गंगे नमस्कार।") and end_conversation.`;
};

const NOT_A_GOODBYE = (said: string, hers: string) =>
  `THE VISITOR SAID ONLY "${said}" ("NO"), BUT YOU DID NOT ASK WHETHER THEY NEED ANYTHING ELSE${hers ? ` (your last words were: "${hers.slice(-200)}", possibly cut off)` : ""}: this is NOT a goodbye. Don't say the ENDING line and don't end the call. They are most likely disagreeing with or correcting what you just said: in one short, gentle line, ask what they mean (for example: "माफ़ कीजिए, आप किस बात के लिए 'नहीं' कह रहे हैं? बताइए, मैं सही जानकारी दूँ।").`;

// The team's script for a feeling (AI Training → Emotions): found by then, else she answers without it
const FEELINGS_WAIT_MS = 400;
// (the scripts loaded at start, so the first call knows whether there are any)
void loadEmotions().catch(() => undefined);

// (her "जी, मैं सुन रही हूँ।" is said at once, before the model is asked: see checkingIn in respond)
// They ask whether she hears them (not her name alone, which may be theirs before they have said it)
const ASKS_IF_HEARD = /सुन|सुनाई|आवाज़?|हेलो|हैलो|हलो|hello|helo|hear|listening|there/iu;
const STILL_THERE =
  'THE VISITOR IS ONLY CHECKING THAT YOU ARE STILL ON THE LINE ("hello?", "गंगा, सुन रही हो?"), perhaps because you went quiet, and you have JUST told them "जी, मैं सुन रही हूँ।". Do NOT say that again, greet them, introduce yourself or start over. In one short line pick up where the conversation was, or answer what they last asked if you hadn\'t yet (for example: "आप हमारी सेवाओं के बारे में पूछ रहे थे — बताइए।"). Never begin it with "ठीक है", "बताती हूँ", "जी, बताती हूँ" or "अच्छा" — you are not about to tell them something they asked for (10 Dec 2026: "जी, मैं सुन रही हूँ।" … "ठीक है, बताती हूँ।" sounded wrong). Nothing left unanswered: say only "बताइए, मैं आपकी क्या मदद करूँ?". Hindi in Devanagari, never in Roman letters.';
// News of a death or loss: no "अच्छा" before her condolence
// Worry: an accident, an injury, someone unwell (her voice softer and slower, as for a loss)
// (an accident also as the speech recognizer writes it: "मेरा दोस्त एक्सटेंड हो चुका है", 27 Nov 2026)
const WORRY = /शव वाहन|शव|अर्थी|श्मशान|शमशान|hearse|दुर्घटना|हादसा|हादसे|टक्कर|एक्सीडेंट|ऐक्सीडेंट|एक्सिडेंट|ऐक्सिडेंट|एक्सीडेन्ट|एक्सिडेन्ट|एक्सडेंट|एक्सटें[डट]\s+हो|\bextend\s+ho\b|एम्बुलेंस|एंबुलेंस|चोट|घायल|खून|बेहोश|अस्पताल में भर्ती|हार्ट अटैक|बीमार|\b(accident|ambulance|injur\w*|hurt|bleeding|unconscious|heart attack)\b/i;
// Her own words of sorrow or worry ("मेरी संवेदनाएँ", "बहुत चिंता हुई"): said in the softer voice too
const SORROW = /शव वाहन|अंतिम संस्कार|अकेले नहीं|हिम्मत|संवेदना|दुख|दुःख|अफ़सोस|अफसोस|चिंता|शांति दें|सम्बल|संबल|ठीक तो हैं|condolence|so sorry|sorry for your loss/i;
const SAD = /देहांत|निधन|गुज़र|गुजर|मृत्यु|नहीं रहे|नहीं रहीं|स्वर्गवास|शांत हो ग|ਦੇਹਾਂਤ|ਗੁਜ਼ਰ|ਮੌਤ|ਨਹੀਂ ਰਹੇ|\b(died|passed away|death|demise|no more)\b/i;
// "नहीं, और कुछ नहीं", "bas", "thank you": the reply is her goodbye, with no "अच्छा।" before it
const CLOSING =
  /^\s*(?:जी\s*)?(?:नहीं|नही|ना|बस|कुछ नहीं|और कुछ नहीं|धन्यवाद|शुक्रिया|थैंक|बाय|ਨਹੀਂ|ਬੱਸ|ਧੰਨਵਾਦ|no|nope|nahi|nahin|bas|thank|thanks|bye|that'?s all)(?![\p{L}\p{M}])/iu;
// The 10-digit mobile number the visitor has just said ("8076750278", "80767 50278"), if that's what they said
const mobileIn = (words: string) => {
  const digits = withDigits(words).replace(/\D/g, "").replace(/^(?:91|0)(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) && !isFakeNumber(digits) ? digits : "";
};
/* Their name, when that is all they said and they said it plainly ("मेरा नाम वंश चौधरी है", "मैं वंश बोल रहा हूँ",
   "my name is Vansh"): taken from their words at once, without waiting on the model (~3 s). Anything else (a name
   alone, a name with a question) goes to the model as before. */
const NAME_SAID = [
  /^(?:जी[,\s]+)?(?:मेरा|हमारा)?\s*(?:शुभ\s*)?नाम\s+(?:है\s+)?(.+?)(?:\s+(?:है|हैं))?$/u,
  /^(?:जी[,\s]+)?मैं\s+(.+?)\s+(?:बोल|बात\s+कर)\s+(?:रहा|रही)\s+(?:हूँ|हूं|हु)$/u,
  /^(?:ji[,\s]+)?(?:my name is|my name's|mera naam|mera name)\s+(.+?)(?:\s+(?:hai|hain))?$/iu,
  /* How people answer "आपको किस नाम से संबोधित करूँ?": "रश्मि नाम से", "चारू कहिए", "आप मुझे चारू कह सकती हैं",
     "call me Charu" (18 Nov: "रश्मि नाम से" fitted none of the above, so it waited ~1.4 s on the model) */
  /^(?:जी[,\s]+)?(?:आप\s+)?(?:मुझे\s+)?(.+?)\s+(?:नाम\s+से|कहिए|कहिये|कहें|कहो|बोलिए|बोलिये|बोलें|बुलाइए|बुलाइये|बुलाएं|बुलाएँ|(?:कह|बोल|बुला)\s+सकती\s+हैं|(?:कह|बोल|बुला)\s+सकते\s+हैं)(?:\s+(?:बुलाइए|बुलाइये|बोलिए|कहिए|संबोधित\s+(?:कीजिए|करें)))?$/u,
  /^(?:ji[,\s]+)?(?:aap\s+)?(?:mujhe\s+)?(.+?)\s+(?:naam\s+se|kahiye|boliye|bulaiye|(?:keh|bol|bula)\s+(?:sakti|sakte)\s+(?:hain|ho))$/iu,
  /^(?:you\s+can\s+)?call\s+me\s+(.+?)$/iu,
  // "My name is Charu" as Sarvam writes English in a Hindi call
  /^(?:माय|मै)\s+नेम\s+(?:इज|इस)\s+(.+?)$/u,
];
const NOT_NAME_WORDS = new Set(
  "से में का की के को ने पर और भी तो ही ना नहीं है हैं लिख लिखिए लीजिए लिखो बता बताया बताइए दीजिए नोट कर करो करें यह ये वो आप तुम मुझे मैं हम hai hain from in at and the is".split(" ")
);
const nameSaid = (words: string) => {
  const said = words.trim().replace(/[।.!,]+$/u, "").trim();
  for (const pattern of NAME_SAID) {
    const name = said.match(pattern)?.[1]?.replace(/\s+(?:जी|ji|jee)$/iu, "").trim();
    if (!name) continue;
    const parts = name.split(/\s+/);
    if (parts.length <= 3 && parts.every((w) => /^[\p{L}\p{M}]+$/u.test(w) && !NOT_NAME_WORDS.has(w.toLowerCase())) && isRealName(name)) return name;
  }
  return "";
};
// Their name said again anywhere in what they said ("मेरा नाम अंजलि चौधरी है, आपको बताया तो"), to put right one she misheard
const NAME_AGAIN = [
  /(?:मेरा|हमारा)\s+(?:शुभ\s+)?नाम\s+(?:है\s+)?([\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+){0,2}?)\s+(?:है|हैं)(?![\p{L}\p{M}])/u,
  /\b(?:mera|my)\s+(?:naam|name)\s+(?:is\s+|hai\s+)?([a-z]+(?:\s+[a-z]+){0,2}?)\s+(?:hai|hain|h)\b/i,
];
const nameAgain = (words: string) => {
  for (const pattern of NAME_AGAIN) {
    const name = words.match(pattern)?.[1]?.replace(/\s+(?:जी|ji|jee)$/iu, "").trim();
    if (name && name.split(/\s+/).every((w) => !NOT_NAME_WORDS.has(w.toLowerCase())) && isRealName(name)) return name;
  }
  return "";
};
/* The words people say around their name when asked it ("हाँ जी, वंश", "मैं विजय हूँ", "वंश है", "वंश नाम है मेरा",
   "I am Vishwa", "it's Vansh", "Vansh here"): taken off, so the name alone is left (24 Nov 2026: answers like these
   weren't taken as a name, and the caller had to say "मेरा नाम … है") */
const BEFORE_NAME =
  /^(?:(?:हाँ|हां|हा|जी|हाँजी|हांजी|हम्म|ओके|अच्छा|हेलो|हैलो|हलो|नमस्ते|नमस्कार|yes|yeah|haan|han|ha|ji|jee|ok|okay|hello|hi|namaste|namaskar)[,\s]+)+/iu;
const SELF = /^(?:मैं|मै|main|mai|i\s+am|i'm|im|it'?s|its|this\s+is)\s+/iu;
const AFTER_NAME =
  /(?:\s+(?:मेरा\s+)?नाम\s+(?:है|हैं)(?:\s+मेरा)?|\s+(?:is\s+)?my\s+name|\s+(?:mera\s+)?naam\s+(?:hai|h)(?:\s+mera)?|\s+(?:है|हैं|हूँ|हूं|हु|जी|ji|jee|here|speaking|hoon|hun|hu|hai|h))+$/iu;
const nameCore = (words: string) =>
  words
    .trim()
    .replace(/[।.!,?]+$/u, "")
    .trim()
    .replace(BEFORE_NAME, "")
    .replace(SELF, "")
    .replace(AFTER_NAME, "")
    .trim();
// A name said on its own ("वंश चौधरी", "हाँ जी, वंश", "मैं विजय हूँ"): a few words that could be one
const nameAlone = (words: string) => {
  const said = nameCore(words);
  const parts = said.split(/\s+/);
  return parts.length <= 3 && parts.every((w) => /^[\p{L}\p{M}]+$/u.test(w) && !NOT_NAME_WORDS.has(w.toLowerCase())) && isRealName(said) ? said : "";
};
// The model's check of a name (chat.names) takes ~0.9 s; a wait for something else that may hang is cut off after this
const NAME_CHECK_MS = 1500;
/* How long her answer may wait for the question's embedding to find an approved answer by meaning (it is made at the
   end of their turn, while Sarvam writes it down, so it is nearly always there): past it, only an exact match counts */
const APPROVED_WAIT_MS = 80;
/* A long answer in the website's call (5 Dec 2026, the team: "ye saara ka saara bolti hai"): her first sentence is said,
   the whole answer is written in the chat, and she says it is there to read. Said in full only in her answer to their
   asking to hear it ("bolkar batao"): every long answer after it is written again (the team, 5 Dec 2026). Safety
   guidance (108, 112, an ambulance) is always said. */
const LONG_SPOKEN_WORDS = 35; // more than this after her first sentence: written, not said
const ON_SCREEN = {
  hi: "मैंने पूरी जानकारी आपकी स्क्रीन पर लिख दी है, आप आराम से पढ़ सकते हैं। चाहें तो मैं बोलकर भी बता सकती हूँ।",
  en: "I have put the full details on your screen so you can read them at your own pace. If you like, I can also tell you aloud.",
};
/* …and when the written answer ends with a question of hers ("क्या आप पूरा प्लान जानना चाहेंगे?"), that question is
   said instead of the offer to say it aloud: with both, "हाँ बोलो" was taken as "say it again" and the same answer came
   back (5 Dec 2026, the team); their yes now answers her question */
const ON_SCREEN_ASKING = {
  hi: "मैंने पूरी जानकारी आपकी स्क्रीन पर लिख दी है।",
  en: "I have put the full details on your screen.",
};
// A bare yes after her offer to say it aloud ("हाँ", "हाँ बोलो", "जी, सुनाइए", "ok bolo"): they want to hear it
const YES_TO_HEAR =
  /^(?:(?:हाँ|हां|हा|जी|जी\s*हाँ|हाँ\s*जी|ठीक\s*है|बिल्कुल|ज़रूर|जरूर|अच्छा|haan|han|ha|haa|ji|jee|yes|yeah|ok|okay|theek\s*hai|thik\s*hai|bilkul|zaroor|jarur|sure)[\s,।.!]*){1,3}(?:(?:बोलो|बोलिए|बोलिये|बोल\s*दो|बोल\s*दीजिए|सुनाओ|सुनाइए|सुनाइये|सुना\s*दो|बताओ|बताइए|बताइये|बता\s*दो|bolo|boliye|bol\s*do|sunao|sunaiye|suna\s*do|batao|bataiye|bata\s*do|please)[\s,।.!]*)?$|^(?:बोलो|बोलिए|बोलिये|सुनाओ|सुनाइए|bolo|boliye|sunao|sunaiye)[\s,।.!]*$/i;
const SPEAK_ALOUD =
  /bol\s*(?:kar|ke|k)\s*(?:hi\s+)?(?:bata|samjha|suna)|sun[ae]?\s*(?:do|dijiye|dijie|dena)|suna\s*(?:do|dijiye|dijie|dena)|padh(?:na|\s*nahi|\s*nahin)|read\s+(?:it\s+)?(?:out|aloud)|(?:tell|explain)\s+(?:it\s+|me\s+)*(?:aloud|verbally|out loud)|can'?t\s+read|बोल\s*(?:कर|के)\s*(?:ही\s+)?(?:बता|समझा|सुना)|सुना\s*(?:दो|दीजिए|दीजिये|देना)|पढ़\s*नहीं|पढ़ना\s*नहीं|बोलकर/i;
const SAY_ALOUD_ALWAYS = /\b(?:108|112)\b|ambulance|emergency|एम्बुलेंस|एंबुलेंस|इमरजेंसी|आपातकाल/i;

// …so the model writes its answer once, as words to say, and never says itself that anything is on the screen
const WRITTEN_FOR_YOU =
  "DETAILS IN THIS CALL: show_in_chat isn't available. Answer in plain spoken sentences (no lists, no '- ' bullets, no numbering): a long answer is put on the visitor's screen for you, and they are told so. Never say yourself that something is written or shown on the screen. An answer about several things (the packages, services, steps, documents) begins with ONE short sentence that names them all — e.g. \"प्री-बुकिंग के तीन पैकेज हैं — सम्मान सेवा, श्रद्धा सेवा और मोक्ष संकल्प सेवा।\" — and only then their details, each in a sentence of its own.";
/* A long answer's first sentence, as said before the rest goes on the screen: itself when short; a list's opening and
   the names it lists ("…तीन पैकेज हैं: सम्मान सेवा, श्रद्धा सेवा और मोक्ष संकल्प सेवा।"); else its first clause */
const OVERVIEW_WORDS = 30;
const spokenOverview = (first: string, english: boolean) => {
  const sentence = first.trim();
  const end = english ? "." : "।";
  const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
  if (!sentence) return "";
  const colon = sentence.search(/[:—–]/);
  if (words(sentence) <= OVERVIEW_WORDS && /[।!?….]["”')]*$/.test(sentence) && !(colon > 0 && /;/.test(sentence))) return sentence;
  if (colon > 0) {
    const intro = sentence.slice(0, colon).trim();
    const items = sentence
      .slice(colon + 1)
      .split(/;|।/)
      .map((item) => item.split(/,|\s(?:जिसमें|जिसमे|जिनमें|जो|जहाँ|which|that|with|including)\s|\s[(–—-]\s?/i)[0].replace(/^\s*(?:और|तथा|एवं|and)\s+/i, "").trim())
      .filter((item) => item && words(item) <= 5);
    if (items.length >= 2 && words(intro) <= 20)
      return `${intro}: ${items.slice(0, -1).join(", ")} ${english ? "and" : "और"} ${items[items.length - 1]}${end}`;
    if (words(intro) >= 3 && words(intro) <= 20) return `${intro}${end}`;
  }
  const clause = sentence.split(/,\s/)[0].replace(/[।.!?…]+$/, "").trim();
  return words(clause) >= 4 && words(clause) <= 20 ? `${clause}${end}` : "";
};

/* Details asked for on WhatsApp (see sendOnWhatsApp): her read-back of their number, their asking for WhatsApp, and
   what she is told on their yes, and once the details are sent */
const READ_BACK_NUMBER = /(?:नंबर|number)\D{0,12}([6-9]\d{9})\D{0,24}(?:सही|right|correct)/i;
const WHATSAPP_ASK = /whats\s*app|व्हाट्स\s*ए?प|व्हाट्सऐप|व्हाट्सअप|वॉट्स\s*ऐप|वॉट्सऐप|वाट्सएप|वाट्सऐप/i;
const SEND_ON_WHATSAPP = (phone: string) =>
  `THEY ASKED FOR THE DETAILS ON WHATSAPP and have just said yes to their number ${phone}. Call send_package_details now with phone "${phone}" (with details: a short text of what you explained, when what they asked for wasn't the Sewa packages). Then say what its "next" tells you. Do NOT offer the call now or a call back instead.`;
// (their yes to the number, anywhere in their words; and their "it's wrong")
const NUMBER_RIGHT = /सही|ठीक|correct|right|हाँ|हां|बिल्कुल|बिलकुल|\b(?:yes|haan|han|sahi|theek|thik|bilkul)\b/iu;
const NUMBER_WRONG = /गलत|ग़लत|wrong|\bgalat\b/iu;
const WHATSAPP_NUMBER_AGAIN = (phone: string) =>
  `THEY ASKED FOR THE DETAILS ON WHATSAPP and you read back their number ${phone}, but their answer isn't clear (it may have been misheard). Only ask once more, in one short line, whether the number is right, for example: "माफ़ कीजिए, ठीक से सुनाई नहीं दिया। क्या आपका नंबर ${phone} सही है?". Do NOT offer the call now, a call back or to connect them with the team.`;
const ALREADY_GAVE =
  /(?:बता|दे)\s*(?:चुक|दिया|दी)|पहले\s*(?:ही\s*)?(?:बता|दे)|already|bata\s*(?:chuk|diya)|de\s*(?:chuk|diya)|भेज(?:ी|ा)?\s*नहीं|nahi\s*bhej|नहीं\s*भेज/iu;
/** Their number in this call: the last one they said or she read back, and whether they said yes to it after she did */
const numberInCall = (history: ChatCompletionMessageParam[]) => {
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    const content = typeof m.content === "string" ? m.content : "";
    const phone = m.role === "user" ? mobileIn(content) : m.role === "assistant" ? content.match(READ_BACK_NUMBER)?.[1] ?? "" : "";
    if (!phone) continue;
    // (said back by her, then their yes: the next thing they said)
    const readBackAt =
      m.role === "assistant" ? i : history.findIndex((h, at) => at > i && h.role === "assistant" && String(h.content ?? "").match(READ_BACK_NUMBER)?.[1] === phone);
    const answer = readBackAt >= 0 ? history.slice(readBackAt + 1).find((h) => h.role === "user") : undefined;
    const words = String(answer?.content ?? "");
    const confirmed =
      Boolean(answer) &&
      !CALL_NO.test(words) &&
      !NUMBER_WRONG.test(words) &&
      (CALL_YES.test(words.trim()) || NUMBER_RIGHT.test(words)) &&
      (!mobileIn(words) || mobileIn(words) === phone);
    return { phone, confirmed };
  }
  return { phone: "", confirmed: false };
};
const SEND_KNOWN_ON_WHATSAPP = (phone: string) =>
  `THEY WANT THE DETAILS ON WHATSAPP and already gave and confirmed their number ${phone} in this call: never ask for their number again. Call send_package_details now with phone "${phone}" (with details: a short text of what you explained, when what they asked for wasn't the Sewa packages). Then say what its "next" tells you. Do NOT offer the call now or a call back.`;
const NUMBER_KNOWN = (phone: string) =>
  `THEY WANT THE DETAILS ON WHATSAPP and gave their number ${phone} in this call already: never ask for their number again. Say only: "जी, आपका नंबर ${phone} है, सही है? मैं उसी पर भेज देती हूँ।" Do NOT offer the call now or a call back.`;
const AFTER_WHATSAPP =
  'THE DETAILS HAVE JUST GONE TO THEIR WHATSAPP (if send_package_details said so): say it in one short line and ask, in your own words, whether they would like to know anything else (for example: "मैंने जानकारी आपके WhatsApp पर भेज दी है। क्या आप कुछ और जानना चाहेंगे?"). If it asks for an OTP or says nothing was sent, do what its "next" says. Do NOT offer the call now or a call back in this reply.';

/* No call now or call back offered unless they ask (see offerHeld): what she is told, what they say when they want to
   book something, her offers that are left out if she makes one anyway, and her question instead of it */
const BOOKING_ASK =
  /\bbook|बुक|आरक्षण|(?:गाड़ी|गाडी|वाहन|एम्बुलेंस|एंबुलेंस|शव\s*वाहन|पंडित|पुजारी|gaadi|gadi|ambulance|hearse|pandit|pujari)[^?.!।]{0,30}(?:चाहिए|चाहिये|भेज|chahiye|chahie|bhej|need)/i;
const NO_CALL_OFFER = {
  hi: 'THEY HAVEN\'T ASKED TO TALK TO ANYONE, FOR A CALL OR A CALL BACK: in this reply don\'t offer the call now, a call back or to connect them with the team or a senior (even where a rule above says to) — only answer them. When you are asking them for something (their number, a choice), that is your only question; otherwise end with a short question of your own that helps them on, for example "क्या आपको कोई और जानकारी चाहिए?". Offer a call only when they ask for one.',
  en: 'THEY HAVEN\'T ASKED TO TALK TO ANYONE, FOR A CALL OR A CALL BACK: in this reply don\'t offer the call now, a call back or to connect them with the team or a senior (even where a rule above says to) — only answer them. When you are asking them for something (their number, a choice), that is your only question; otherwise end with a short question of your own that helps them on, for example "Would you like to know anything else?". Offer a call only when they ask for one.',
};
const CALL_OFFER_SAID =
  /(?:कॉल-?\s*बैक|call\s*-?\s*back)[^?]{0,50}(?:नोट|दर्ज|अरेंज|note|arrange|schedule|register)|(?:बात|connect)[^?]{0,40}(?:करवा|करा)\s*(?:दूँ|दूं|दें|सकती)|(?:वरिष्ठ|सीनियर|senior)\s+(?:अधिकारी|officer)[^?]{0,60}(?:उपलब्ध|available)/iu;
const CALL_TOOLS = new Set(["request_callback", "verify_callback_otp", "callback_details", "call_me_now"]);
const ANYTHING_ELSE_ASKED = /(?:कोई|कुछ)\s+और\s+(?:जानकारी|जानना|मदद|सहायता)|anything\s+else/iu;
const ANYTHING_ELSE = { hi: "क्या आपको कोई और जानकारी चाहिए?", en: "Would you like to know anything else?" };

/* A phone call — the team on hand (11 Dec 2026, the team: a friend had died, she gave the helpline number to someone
   already on the helpline and asked where the body was; "कराओ" got "जोड़ रही हूँ" and no one was connected):
   - URGENT_WORDS: a death, a body, a hearse, an ambulance, an accident — her next reply only offers the team at once;
   - ASKS_FOR_TEAM / a yes to her offer (TEAM_OFFERED, YES_TO_TEAM): her handover line and the transfer, not left to the model */
// (12 Dec 2026: "मेरे भाई का इंतकाल हो गया", "वहीं डेथ हो गया" got the helpline number)
const URGENT_WORDS =
  /इंतकाल|इन्तकाल|इंतक़ाल|वफ़ात|वफात|डेथ|डैथ|देहावसान|\b(?:intekal|intkal|inteqal|wafat)\b|देहांत|देहान्त|निधन|गुज़र\s*ग|गुजर\s*ग|मृत्यु|मौत|मर\s*(?:गए|गया|गई|गयी|चुक)|स्वर्गवास|नहीं\s*रहे|शव|लाश|पार्थिव|बॉडी|एम्बुलेंस|एंबुलेंस|अम्बुलेंस|हियर्स|एक्सीडेंट|इमरजेंसी|आपातकाल|\b(?:dehant|nidhan|guzar|death|died|dead|passed\s+away|body|ambulance|hearse|accident|emergency|urgent)\b/iu;
const ASKS_FOR_TEAM =
  /(?:सीनियर|अधिकारी|ऑफिसर|ऑफ़िसर|मैनेजर|टीम|इंसान|कस्टमर\s*केयर|senior|officer|manager|team|human|person|customer\s*care)\s*(?:से|को|ko|se|with|to)?\s*(?:मेरी\s*|मेरा\s*|meri\s*)?(?:बात|baat|connect|जोड़|जोड|talk|speak)|बात\s*(?:करा|करवा)(?:ओ|इए|इये|ए|\s*दो|\s*दीजिए|\s*दें)|बात\s*कब\s*(?:होगी|कराओगे)|(?:कॉल|call)\s*(?:ट्रांसफर|transfer|जोड़|connect)|(?:transfer|connect)\s*(?:my|the|me)\b|जल्दी\s*(?:करवाओ|कराओ|करवा\s*दो|करा\s*दो|जोड़ो|जोड़\s*दो)|डायरेक्ट\s*बात|direct\s*baat/iu;
const TEAM_OFFERED = /अधिकारी\s*से\s*(?:आपकी\s*)?(?:कॉल|बात)?\s*(?:जोड़|करवा)|जोड़\s*दूँ|जोड़\s*दूं|करवा\s*दूँ|करवा\s*दूं|connect\s+you|shall\s+i\s+connect/iu;
const YES_TO_TEAM =
  /^(?:जी|हाँ|हां|हा|हान|हम्म|ठीक|बिल्कुल|ज़रूर|जरूर|करवा|करा|जोड़|कर|मिला|प्लीज़|प्लीज|ओके|अभी|तुरंत|फटाफट|yes|haan|han|ha|ji|ok|okay|sure|please|jaldi|जल्दी|karwa|karva|krwa|krva|kara|kra|jod|mila|connect|abhi|turant)/iu;
/* "What if…" — a death or a move asked about for later, as in pre-booking — isn't urgent (13 Dec 2026: "अगर उस व्यक्ति की
   हो गई वहीं पर?", and "मैं अभी दूसरे शहर…" after her pre-booking answers about the पार्थिव शरीर, got the urgent offer twice) */
const WHAT_IF =
  /(?:अगर|यदि|मान\s*(?:लो|लीजिए|लीजिये)|suppose|by\s*chance|in\s*case|\bif\b|\bagar\b).{0,80}(?:हो\s*(?:जाए|जाये|जाती|जाता|गई|गयी|गया)|शिफ्ट|shift|happen|dies|died)|भविष्य|future/iu;
const PRE_BOOKING_TALK = /प्री-?\s*बुकिंग|pre-?\s*booking/iu;
/* A long call (13 Dec 2026, the team: a caller asked Ganga questions for 23 minutes, and the team explained it better):
   after TEAM_OFFER_AFTER_MS on the phone, with an answer she can give only in general, she offers the team once, in a
   natural line — and goes on answering if they'd rather. Again at most once more, TEAM_OFFER_AGAIN_MS later. */
const TEAM_OFFER_AFTER_MS = 5 * 60_000;
const TEAM_OFFER_AGAIN_MS = 10 * 60_000;
const TEAM_OFFERS_AT_MOST = 2;
const LONG_CALL_TEAM = (minutes: number, again: boolean) =>
  `YOU HAVE BEEN TALKING WITH THE CALLER FOR ABOUT ${minutes} MINUTES. Answer what they asked now, as usual, short. Then — only if it is something our team can explain better for their own case (an exact cost or quotation, the agreement and its terms, payment or booking steps, their particular situation, anything you could answer only in general) — end the reply, instead of your usual closing question, with a warm offer of the team in your own natural words, in the language of the call, e.g. ${
    again
      ? '"अगर चाहें तो इस पर मैं हमारी टीम से भी आपकी सीधे बात करवा दूँ? वरना आप मुझसे पूछते रहिए।"'
      : '"वैसे ये बातें हमारे वरिष्ठ अधिकारी आपके case के हिसाब से और अच्छे से समझा पाएँगे — आप कहें तो मैं अभी उनसे आपकी बात करवा दूँ? या आप मुझसे ही पूछते रहिए, मैं यहीं हूँ।"'
  } If what they asked now isn't such a question, just answer it and don't offer the team in this reply. Never say you can't answer, never stop helping, never push: if they'd rather carry on with you, answer them as before.`;
/* Her explanations already given in this call (13 Dec 2026: refund, terms, the instalments and the documents explained
   over and over, unasked, in one call): named to her with every reply, so she doesn't bring them up again */
const EXPLAINED: { name: string; said: RegExp }[] = [
  { name: "refund / cancellation", said: /refund|रिफंड|cancellation|कैंसलेशन|कैंसिलेशन|रद्द/iu },
  { name: "terms & conditions", said: /terms|टर्म्स|शर्तें/iu },
  { name: "the instalment (किस्त) plan", said: /instal|किस्त|किश्त|इंस्टॉलमेंट|\bEMI\b|ईएमआई/iu },
  { name: "the documents needed", said: /documents?|डॉक्यूमेंट|दस्तावेज़|दस्तावेज|age\s*proof/iu },
  { name: "the doctor's check-up", said: /doctor|डॉक्टर/iu },
  { name: "the three pre-booking plans and their rates", said: /सम्मान\s*सेवा|29,?999|69,?999/iu },
  { name: "full (one-time) payment", said: /एकमुश्त|full\s*payment|direct\s*payment/iu },
  { name: "what is extra / exclusions", said: /exclusion|एक्सक्लूज़न|extra\s*(?:vehicles?|charges?|service)|अलग\s*से\s*(?:लग|देना)/iu },
  { name: "the written quotation", said: /quotation|कोटेशन/iu },
];
const EXPLAINED_NOTE = (told: string[], askedAgain: string[]) =>
  `ALREADY EXPLAINED IN THIS CALL: ${told.join("; ")}. Don't explain these again on your own, don't add them to another answer, and don't offer to explain them again ("क्या आप चाहेंगे कि मैं … भी बता दूँ?").${
    askedAgain.length
      ? ` THEY ARE ASKING ABOUT ${askedAgain.join(" / ").toUpperCase()} AGAIN NOW: begin with "जैसा मैंने अभी बताया था," (if they say they didn't follow: "मैंने पहले बताया था, फिर से बता देती हूँ —") and answer in one or two short sentences, only what they ask — the whole of it again only if they ask for the details.`
      : ""
  }`;
// (a death long ago — a barsi, a shraddh, "11 महीने पहले" — isn't urgent)
const PAST_DEATH =/महीन|साल|वर्ष|बरसी|तेरहवीं|श्राद्ध|पिंड|पुण्यतिथि|\b(?:months?|years?|barsi|shraddh|terahvi|tehravi|pind)\b/iu;
const NO_TO_TEAM = /नहीं|नही|मत|ना\b|\bno\b|\bnahi\b|\bmat\b|बाद\s*में|later/iu;
/* They ask where the office is, for its address — or, right after she gave it, to hear it again ("फिर से बताइए", "लिख
   रहा हूँ"): she gives it in full every time they ask. Only unasked she doesn't say it again (12 Dec 2026: six times over
   in one call, with other answers) */
const ASKS_ADDRESS =
  /address|एड्रेस|ऐड्रेस|लोकेशन|location|(?:ऑफिस|ऑफ़िस|office|दफ़्तर|दफ्तर|सेंटर|center|centre)\s*(?:\S+\s+){0,3}(?:कहाँ|कहां|किधर|kahan|kaha|kidhar|where)|(?:कहाँ|कहां|किधर|kahan|kidhar|where)\s*(?:\S+\s+){0,3}(?:ऑफिस|ऑफ़िस|office|दफ़्तर|दफ्तर)|पता\s*(?:\S+\s+){0,2}(?:बता|दीजिए|दो\b|भेज|लिखवा|बोल)|(?:ऑफिस|ऑफ़िस|दफ़्तर|दफ्तर|आपका|आपके|कंपनी)\s*(?:का|की)?\s*पता/iu;
const ADDRESS_SAID = /12\/29|प्लॉट\s*नंबर|Plot\s*No/iu;
const ASKS_AGAIN = /फिर\s*से|दोबारा|एक\s*बार\s*(?:और|फिर)|repeat|again|समझ\s*नहीं\s*आया|सुनाई\s*नहीं|लिख\s*(?:रहा|रही|लूँ|लूं|लेता|लेती)|धीरे/iu;
const ADDRESS_AGAIN =
  'THEY ARE ASKING FOR THE OFFICE ADDRESS AGAIN: give it again in full, slowly and clearly, as kindly as the first time — never "मैंने पहले बताया था" or "जैसा मैंने बताया". Only the office they ask about; "आपका हार्दिक स्वागत है" only if they say they will come.';
const ADDRESS_UNASKED =
  "YOU HAVE ALREADY GIVEN THE OFFICE ADDRESS IN THIS CALL and they haven't asked for it now: don't say it again on your own (not with another answer, not to close a reply). Whenever they ask for it, give it again in full.";
/* A death or a body to move already in the call (her words or theirs, 12 Dec 2026: "AIIMS से शमशान घाट तक", "पार्थिव शरीर
   अभी अस्पताल में है"): "अभी", "तुरंत", "जल्दी" then is urgent too — she offers the senior at once */
const BODY_CONTEXT = /श्मशान|शमशान|मसान|मोर्चरी|पोस्टमार्टम|पोस्ट\s*मार्टम|पार्थिव|शव\s*वाहन|cremation|crematorium|mortuary|post\s*-?\s*mortem|dead\s*body/iu;
const RIGHT_NOW = /अभी|तुरंत|तुरन्त|जल्दी|फ़ौरन|फौरन|इसी\s*वक़?्त|इमरजेंसी|\b(?:abhi|turant|jaldi|urgent|asap|immediately|right\s+now)\b/iu;
/* Her question for what the call to the senior is about ("यदि आप संक्षेप में विषय बता दें…"): their answer is waited for
   whole (12 Dec 2026: she transferred while they were still telling it), and no transfer goes with the question itself */
const TOPIC_ASKED = /संक्षेप\s*में\s*(?:विषय|बता)|विषय\s*बता|tell\s+me\s+(?:briefly\s+)?what\s+it'?s\s+about/iu;
const TOPIC_WAIT_MS = 2000;
const TOPIC_WAITS = 2;
/* A faint or unclear voice on the phone (12 Dec 2026, the team: "user ki aawaz slow aae toh bol dena thoda jor se bole"):
   her answer asks them, kindly, to speak a little louder — at most LOUDER_AT_MOST times a call, LOUDER_EVERY_MS apart. The
   level is speechLevel's (the loud parts of their turn, 0–1; in the logs in dBFS, to set it by); Deepgram's sureness the
   mean of its words' */
const FAINT_LEVEL = 0.025;
const UNCLEAR_SURE = 0.55;
const LOUDER_EVERY_MS = 20_000;
const LOUDER_AT_MOST = 3;
const LOUDER_SAID = /ज़ोर\s*से|जोर\s*से|louder|आवाज़\s*(?:थोड़ी\s*)?(?:धीमी|साफ़\s*नहीं)/iu;
const FAINT_NOTE = (faint: boolean) =>
  `THE CALLER'S VOICE IS ${faint ? "VERY FAINT (low volume)" : "UNCLEAR"} ON THE LINE — the speech recognizer is unsure of their words. If what they said doesn't make clear sense in this conversation, don't guess and don't answer something else: say only, kindly, "${
    faint ? "माफ़ कीजिए, आपकी आवाज़ थोड़ी धीमी आ रही है — क्या आप थोड़ा ज़ोर से बोल सकते हैं?" : "माफ़ कीजिए, आपकी आवाज़ साफ़ नहीं आ रही — क्या आप एक बार फिर, थोड़ा ज़ोर से बोल सकते हैं?"
  }" (English: "I'm sorry, your voice is a little ${faint ? "faint" : "unclear"} — could you please speak a bit louder?"). If you understood them, just answer them.`;
const URGENT_NOTE =
  'THE CALLER HAS AN URGENT NEED (a death, a body to move, a hearse or an ambulance, an accident). They are ALREADY on the Namo Gange Trust helpline with you: never give them a helpline number, and ask nothing now. Say only, in their language, calm and professional: one short line of sorrow if someone has died ("आपके दोस्त के निधन का हमें बहुत दुःख है।"), then "[नाम] जी, क्या मैं अभी आपकी कॉल हमारे वरिष्ठ अधिकारी से जोड़ दूँ? वे तुरंत सारी व्यवस्था में आपकी मदद करेंगे।" (English: "Shall I connect your call to our senior officer right now? They will help you with all the arrangements at once.") — nothing else, and no tool now: their yes comes next. Never ask what it is about ("संक्षेप में विषय") in an urgent case.';

/* The AI can't answer at all (OpenAI out of credits, its key refused — chat.health): a phone call is handed to the team
   (the line has the handover words, so the transfer goes ahead), else the helpline — never "say it again" over and over
   (11 Dec 2026: OpenAI's credits ran out and every reply was "नेटवर्क में थोड़ी दिक्कत आ गई") */
const AI_DOWN = {
  transfer: {
    hi: "माफ़ कीजिए, अभी मेरी तरफ़ से जवाब देने में दिक्कत आ रही है। जी, मैं अभी आपकी कॉल हमारे अधिकारी से जोड़ रही हूँ। कृपया लाइन पर बने रहिए।",
    en: "Sorry, I'm having trouble answering right now. I'm connecting your call to our officer — please stay on the line.",
  },
  helpline: {
    hi: `माफ़ कीजिए, अभी मेरी सेवा में तकनीकी दिक्कत है। तुरंत मदद के लिए कृपया हमारी 24×7 हेल्पलाइन ${CONTACT.helpline} पर कॉल कीजिए, हमारी टीम आपकी मदद करेगी।`,
    en: `Sorry, I'm facing a technical problem right now. For help at once, please call our 24×7 helpline ${CONTACT.helpline}; our team will help you.`,
  },
};
// Her answer couldn't be written (OpenAI unreachable or timed out): said instead of silence
const REPLY_FAILED = {
  hi: "माफ़ कीजिए, नेटवर्क में थोड़ी दिक्कत आ गई। क्या आप अपनी बात एक बार फिर बोलेंगे?",
  en: "Sorry, there was a small network problem. Could you please say that once more?",
};

// A question or a request (it gets "अच्छा, बताती हूँ।"); anything else gets "जी, समझ गई।"
const ASKS =
  /[?？]|क्या|कैसे|कितन|कब |कहाँ|कहां|कौन|बताइए|बताइये|बताओ|बताएं|बताएँ|चाहिए|करवाना|करना है|ਕੀ|ਕਿਵੇਂ|ਕਿੰਨ|ਕਦੋਂ|ਕਿੱਥੇ|ਦੱਸੋ|ਚਾਹੀਦਾ|\b(what|how|when|where|who|which|can|could|is there|price|cost|need|want)\b/i;
// The visitor takes the call off hold (the website's Hold button)
export const BACK_FROM_HOLD =
  // (only the topic's name: 7 Dec 2026, after "हम प्री-बुकिंग की बात कर रहे थे" she explained pre-booking all over again)
  "THE VISITOR HAS JUST TAKEN THE CALL OFF HOLD. Don't greet them or introduce yourself again. Say ONLY this, with the topic in two to four words: \"जी, हम <topic> की बात कर रहे थे। बताइए, आगे क्या जानना चाहेंगे?\" (in English: \"We were talking about <topic>. What would you like to know next?\") — nothing else: never explain the topic again or repeat any detail already given. If something was left half done (a number to confirm, a time for the call back), ask for that instead. If nothing had been discussed yet, just ask how you can help.";

// Her line naming what they were talking about ("हम प्री-बुकिंग की बात कर रहे थे", "we were talking about…")
const RECALLS_TOPIC = /बात\s+(?:कर\s+)?(?:रहे|रही)\s+थे|baat\s+kar\s+rahe\s+the|talking\s+about|were\s+discussing/i;

/* The visitor closed the chat and opened it again (the same conversation, kept on the server and restored in the chat):
   no new greeting, no name asked again, the conversation goes on from its last words */
export const BACK_IN_CHAT =
  "THE VISITOR HAS COME BACK TO THIS CONVERSATION (they closed the chat and opened it again). Don't greet them, introduce yourself or ask their name again. Say ONLY this, with the topic in two to four words: \"जी, हम <topic> की बात कर रहे थे। बताइए, आगे क्या जानना चाहेंगे?\" (in English: \"We were talking about <topic>. What would you like to know next?\") — nothing else: never explain the topic again or repeat any detail already given. If something was left half done (a number to confirm, a time for the call back), carry on with that instead. If nothing had been discussed yet, just ask how you can help.";

/* …and either of those when she doesn't know their name yet: their name first, as at any start (7 Dec 2026: back in the
   chat, she went on "पिछली बार हमने मोक्ष धाम की बात की थी…" to someone whose name she didn't have) */
export const BACK_WITHOUT_NAME =
  "THE VISITOR HAS COME BACK TO THIS CONVERSATION (they reopened the chat, or took the call off hold), and you DON'T KNOW THEIR NAME YET. Don't greet them again or introduce yourself, and don't bring up what you were talking about yet: your whole reply is one short warm line asking for their name (for example: \"जी, आगे बात करने से पहले बता दीजिए, आपको किस नाम से बुलाऊँ?\"). Once they tell it, call update_visitor and carry on from where you left off. Only if the conversation was about a death or an urgent need, carry on with that first and ask the name later.";

// Only when her answer hasn't started this long after she began on it (counted from the reply, not from when the
// visitor stopped: writing their words down takes a second or two of its own)
// 1.8 s (was 1 s, 20 Nov 2026): her answers now start in about a second, and a short line said first holds the
// answer back behind it ("ठीक है, बताती हूँ।" takes a second to say), so it is only for an answer that is really late
const FILLER_AFTER_MS = 1800;
/* No short line ("जी, देखती हूँ।") before her answer to these: a death in English or Roman letters, a question about
   her own life or what AI she is, a crisis, a dark or rude remark (4 Dec 2026: "Ji, dekhti hoon. Yeh sunkar bahut dukh
   hua", "Ji, dekhti hoon. Arey, main ek AI…") */
const NO_SHORT_LINE =
  /सुन\s*(?:रही|रहे)\s*(?:हो|हैं)|\bsun\s*rah[ie]\s*ho\b|आवाज़?\s*आ\s*रही|dead\s*body|\bdied\b|\bdeath\b|\bmaut\b|mar\s*ga(?:ya|yi|ye)\b|suicide|सुसाइड|आत्महत्या|लाश|पार्थिव|shaadi|shadi|शादी|chat\s*gpt|claude|gemini|smuggl|स्मगल|गायब|chhupa|छुपा|saale|साले|bhains|भैंस|bhainch/iu;
/* After a short line, this many replies have none, however late they are. Before (19 Nov 2026) one came every other
   reply whenever the model took over a second, which it often does: 108 of 347 replies began with one ("जी, समझ गई।",
   "जी, अभी बताती हूँ।"…), and the model, seeing its replies begin so, began 69 more with one of its own. */
const REPLIES_WITHOUT_SHORT_LINE = 3;
// The language Sarvam heard (other than Hindi and English, which the model follows by itself): the reply is told to use it
const LANGUAGES: Record<string, string> = {
  pa: "Punjabi, written in Gurmukhi",
  bn: "Bengali, written in Bengali script",
  gu: "Gujarati, written in Gujarati script",
  mr: "Marathi, written in Devanagari",
  ta: "Tamil, written in Tamil script",
  te: "Telugu, written in Telugu script",
  kn: "Kannada, written in Kannada script",
  ml: "Malayalam, written in Malayalam script",
  od: "Odia, written in Odia script",
  ur: "Urdu, in Urdu words written in Devanagari",
};
/* A regional language (Gujarati, Bengali…) is taken only when heard this many turns running, or asked for — 11 Dec 2026:
   a Rajasthani caller's Hindi was heard as Gujarati once and she went on in Gujarati */
const REGIONAL_TO_SWITCH = 2;
/* The phone network's own announcement — the caller put her on hold, a call waiting: "The person you are speaking with has
   put your call on hold. Please stay on the line." / "आप जिस व्यक्ति से बात कर रहे हैं, उसने आपकी कॉल को होल्ड पर रखा है"
   (12 Dec 2026: she answered it six times over, in English and Hindi). Not the caller: she stays quiet, and its pieces
   heard for a while after it too (CARRIER_PIECE), until the caller speaks again */
const CARRIER_HOLD =
  /put\s+your\s+call\s+on\s+hold|has\s+put\s+your\s+call|person\s+you\s+are\s+speaking\s+with|your\s+call\s+is\s+on\s+hold|the\s+number\s+you\s+(?:are\s+calling|have\s+dialled)|is\s+busy\s+on\s+another\s+call|होल्ड\s*पर\s*रख|जिस\s*व्यक्ति\s*से\s*(?:आप\s*)?बात\s*कर\s*रहे|जिस\s*नंबर\s*पर\s*आप|दूसरी\s*कॉल\s*पर\s*व्यस्त/iu;
const CARRIER_PIECE = /line|लाइन|hold|होल्ड|व्यक्ति|speaking|बने\s*रह|stay|put\s+your|रखा\s*है|प्रतीक्षा|please\s+wait/iu;
// How long after it its pieces are left unanswered
const CARRIER_QUIET_MS = 90_000;
/* Her lines that ask their name: asked twice and they talk of something else, she helps first and asks again only once,
   later (12 Dec 2026: "जी, पहले अपना नाम बता दीजिए" again and again while the caller told of a dog to be cremated) */
const ASKS_FOR_NAME = /नाम\s*(?:बता|बताइए|बताएँ|बताएं)|किस\s*नाम\s*से|आपका\s*(?:शुभ\s*)?नाम|अपना\s*(?:असली\s*)?नाम|your\s+(?:good\s+)?name/iu;
const NAME_ASKS_BEFORE_HELP = 2;
const NAME_AFTER_HELP =
  "THEY HAVEN'T SAID THEIR NAME though you asked twice: don't ask for it again now. Help with what they say they need, fully; only once that is done you may ask once, lightly (\"वैसे, आपका नाम क्या है?\"), and never press.";
/* Her closing question ("क्या आपको कोई और जानकारी चाहिए?", "और कुछ मदद चाहिए?", "anything else?") — not any line with
   "किसी और" in it ("क्या पार्थिव शरीर किसी और अस्पताल में है?" answered "नहीं" isn't a goodbye) */
const ASKED_ANYTHING_MORE =
  /(?:कोई|कुछ)\s*और\s*(?:जानकारी|मदद|सहायता|सवाल|बात|सेवा)|और\s*(?:कोई|कुछ)\s*(?:जानकारी|मदद|सहायता|सवाल|बात|सेवा|चाहिए|पूछना)|और\s*किस\s*(?:बात|तरह)|anything\s*else|any\s*other\s*(?:question|information|help)|(?:koi|kuch)\s*aur\s*(?:jankari|jaankari|madad|sawal)/iu;
/* "हिंदी में बात करो", "मुझे हिंदी आती है", "हिंदी हिंदी" — even the half of it in one turn ("मैडम हिंदी हिंदी बात" … "में बात
   करिए"): Hindi from now on, whatever Sarvam hears */
const HINDI_ASKED =
  /(?:हिंदी|हिन्दी|\bhindi\b)\s*(?:में|मे|\bme\b|\bmein\b|\bmain\b)?\s*(?:ही\s*)?(?:बात|बोल|करो|करिए|करिये|कीजिए|आती|समझ|\bbaat\b|\bbol|\bkaro\b|\bkariye\b|\baati\b)|(?:हिंदी|हिन्दी|\bhindi\b)[\s,]+(?:हिंदी|हिन्दी|\bhindi\b)/iu;
// The languages Sarvam hears, by the names askedLanguage gives them
const LANGUAGE_NAME: Record<string, string> = {
  pa: "Punjabi", bn: "Bengali", gu: "Gujarati", mr: "Marathi", ta: "Tamil", te: "Telugu", kn: "Kannada", ml: "Malayalam", od: "Odia", ur: "Urdu",
};
/* Punjabi written in Devanagari → Gurmukhi: the letters sit at the same places in both blocks (0x100 apart); the few
   Devanagari has and Gurmukhi doesn't are spelled as Punjabi spells them */
const GURMUKHI_SPELLINGS: Record<string, string> = { "ष": "ਸ਼", "ऋ": "ਰਿ", "ृ": "੍ਰਿ", "ॉ": "ੋ", "ऑ": "ਓ", "ॅ": "ੈ", "ऍ": "ਐ", "ः": "", "।": "।", "॥": "॥" };
const toGurmukhi = (text: string) =>
  text.replace(/[\u0900-\u097F]/g, (letter) => {
    if (letter in GURMUKHI_SPELLINGS) return GURMUKHI_SPELLINGS[letter];
    const same = String.fromCharCode(letter.charCodeAt(0) + 0x100);
    return /\p{Script=Gurmukhi}/u.test(same) ? same : letter;
  })
    // As Punjabi is written: tippi (ੰ) after a consonant or a short vowel (ਅੰਤਿਮ, ਸੰਸਕਾਰ), and no halant except
    // before ਰ, ਹ, ਵ (ਸਂਸ੍ਕਾਰ → ਸੰਸਕਾਰ)
    .replace(/([ਅਇਉਕ-ਹਿੁੂ])ਂ/g, "$1ੰ")
    .replace(/੍(?![ਰਹਵ])/g, "");

// Words Punjabi has and Hindi doesn't: only with one of them is a sentence Sarvam heard as Punjabi taken as Punjabi
/* Words only Punjabi uses — in Gurmukhi (as Sarvam writes Punjabi) and in Devanagari (as Deepgram writes it). Not those
   Hindi has too: Sarvam wrote Hindi in Gurmukhi now and then ("…ਕਰਵਾ ਦੇ", "ਥੋੜੀ ਸੀ"), and with ਦੇ / ਦੀ / ਸੀ / ਦਾ in it the
   call was taken for Punjabi and stayed in it (24 Nov 2026: "senior se connect karvao" was answered in Punjabi) */
const PUNJABI_WORDS =
  /(?<![\p{L}\p{M}])(ਨੂੰ|ਮੈਨੂੰ|ਤੁਹਾਨੂੰ|ਸਾਨੂੰ|ਤੁਸੀਂ|ਤੁਹਾਡੇ|ਤੁਹਾਡਾ|ਤੁਹਾਡੀ|ਅਸੀਂ|ਸਾਡੇ|ਸਾਡਾ|ਸਾਡੀ|ਹੋਇਆ|ਗਿਆ|ਚਾਹੀਦਾ|ਚਾਹੀਦੀ|ਚਾਹੀਦੇ|ਲਈ|ਨਾਲ|ਵਿੱਚ|ਵਿਚ|ਕਿੱਥੇ|ਕਿਵੇਂ|ਕਿੱਦਾਂ|ਤੋਂ|ਕਰਦਾ|ਕਰਦੇ|ਕਰਦੀ|ਸਕਦਾ|ਸਕਦੇ|ਸਕਦੀ|ਜਾਂਦਾ|ਹੁੰਦਾ|ਦੱਸੋ|ਦੱਸ|ਹੈਗਾ|ਹੈਗੀ|ਕੀਤਾ|ਨੂੰ|नूं|मैनूं|तुहानूं|सानूं|तुसीं|तुहाडा|तुहाडे|तुहाडी|असीं|साडा|साडे|साडी|चाहीदा|चाहीदी|कित्थे|किवें|किद्दां|दस्सो|विच्च|हैगा|हैगी)(?![\p{L}\p{M}])/gu;
/** How many Punjabi-only words (PUNJABI_WORDS) are in what they said */
const punjabiWords = (text: string) => new Set(text.match(PUNJABI_WORDS) || []).size;
// Punjabi words it takes to switch a Hindi call to Punjabi (a call already in Punjabi stays so with one)
const PUNJABI_TO_SWITCH = 2;
// Gurmukhi → Devanagari (the same places, 0x100 apart): tippi as anusvara, the doubling mark left out
const toDevanagari = (text: string) =>
  text
    .replace(/\u0A38\u0A3C/g, "\u0936") // \u0A38\u0A3C written as \u0A38 + nukta \u2192 \u0936
    .replace(/\u0A70/g, "\u0902")
    .replace(/\u0A71/g, "")
    .replace(/[\u0A00-\u0A7F]/g, (letter) => {
      const same = String.fromCharCode(letter.charCodeAt(0) - 0x100);
      return /\p{Script=Devanagari}/u.test(same) ? same : letter;
    });

// What her answer would have started with anyway, after her short line ("जी, अस्थि विसर्जन…" → "अस्थि विसर्जन…")
const LEADING_ACK = /^(जी\s*हाँ|हाँ\s*जी|जी\s*बिल्कुल|जी|अच्छा(\s*जी)?|ठीक\s*है|हम्म+|बिल्कुल|ज़रूर|ਹਾਂ\s*ਜੀ|ਜੀ|ਅੱਛਾ|sure|okay|ok|alright|right|of course)[\s,।.!]+/iu;
// …and a sentence that only says she understood (19 Nov 2026: "जी, अभी बताती हूँ। समझ गई। मैंने इसलिए…")
const ACK_SENTENCE = /^((मैं\s*)?(आपकी\s*बात\s*)?समझ\s*गई|अवश्य|I\s*see|I\s*understand)\s*[,।.!]+\s*/iu;
const withoutAcknowledgement = (sentence: string) => sentence.replace(LEADING_ACK, "").replace(ACK_SENTENCE, "").trim();
// A casual word before news of a death or an accident ("अरे, ये सुनकर बहुत चिंता हुई", 27 Nov 2026): taken off, said and shown
const CASUAL_START = /^(?:अरे(?:\s*रे)?|अच्छा(?:\s*जी)?|ओहो|ओह\s*हो|हम्म+|ठीक\s*है|arre|are|achha|acha|accha|hmm+)[\s,!।.…]+/iu;
/* The greeting opens a conversation and is said for her (the website's welcome, AI Training's greeting): a reply of
   hers never opens with it (19 Nov 2026, in a call carried on from before: "नमो गंगे नमस्कार। आगामी त्यौहारों में…").
   Her farewell (the ending, closing with "नमो गंगे नमस्कार।") is another line, and stays. */
const GREETING_AGAIN = /^(नमो\s*गंगे\s*नमस्कार|namo\s*gange\s*namaskar)([\s,]+[\p{L}\p{M}]+(\s+[\p{L}\p{M}]+)?\s+(जी|ji))?[\s,।.!]*/iu;
// …her goodbye already said (anywhere but the start of the reply: there it is the greeting)
const FAREWELL_SAID = /नमो\s*गंगे\s*(?:नमस्ते|नमस्कार)|namo\s*gange\s*(?:namaste|namaskar)/iu;
let linesMade = false;
const ECHO_SHARE = 0.6; // words heard while Ganga speaks that are mostly hers are her voice coming back
// If Deepgram never says the visitor has finished (no speech_final / UtteranceEnd), their turn ends this long after the
// last words it was sure of (well after Deepgram's own 1-second utterance end, so a pause mid-sentence never cuts them off)
// How long she waits after the visitor stops before answering: admin → Chatbot Settings (else DEEPGRAM_ENDPOINTING_MS)
const turnEndFallbackMs = () => Math.max(3000, endpointingMs() + 2000);
/* After a longer sentence Deepgram often doesn't say speech_final, and its UtteranceEnd comes a second after their last
   word (~1.4 s in tests). When what it is sure of ends a sentence ("।", "?", ".") and no new words come for this long,
   their turn has ended; if they go on, she stops and listens as usual. */
const SENTENCE_DONE = /[.?!।]["”')]*\s*$/u;

/* "Namo Gange Trust" as speech recognition often writes it, worse on a phone line ("मुख्य वॉयेज", "मुक्षा वोयेज",
   "mukhya voyage"): put right before Ganga reads it. Only with the second word — "मुख्य" alone is ordinary Hindi. */
// (and as it was heard in the calls of 18–19 Nov: "मौका voice", "मोक्शा वॉयज", "Moxo boys", "मोक्ष बॉयज")
const BRAND_HI =
  /(?:मुख्य|मुख्या|मुक्ष|मुक्षा|मुक्ष्य|मोक्ष|मोक्षा|मोक्स|मोक्सा|मोक्श|मोक्शा|मौक्ष|मौक्षा|मौका|मौक़ा|मोका|मोख|मोख्य|मोक्ष्य)\s*[-,]?\s*(?:वॉयेज|वॉयज|वोयेज|वोयज|वायेज|वायज|वॉएज|वोएज|वॉयेस|वोयेस|बॉयज|बॉयज़|बोयेज|बॉयेज|वॉइज|वोइज|वॉयेज़|वॉयज़|वायज़|वोयाज|वॉयाज|वॉयस|वोयस|वॉइस|वाइस|वायस|voice|voyage|boys)(?![\p{L}\p{M}])/giu;
const BRAND_EN = /\b(?:moksha?|mokhsa|mokhya|mukhya+|muksha|moksa|mokshya|moksh|moxo|mauka|moka)\s*[-,]?\s*(?:voyage|voyaj|voyej|voyaje|voyes|boyage|voyez|voyaz|voice|boys|boyz)\b/gi;
const brandHeard = (text: string) => text.replace(BRAND_HI, "नमो गंगे ट्रस्ट").replace(BRAND_EN, "Namo Gange Trust");
/* "नमो गंगे ट्रस्ट करती क्या है?" — what we do, however the name came out (28 Nov 2026, a phone call: her answer was that
   she didn't understand; only "मोक्ष बताओ क्या है" was answered): its name, a word like it, "आपकी कंपनी" or "आप" right
   before "क्या करती है" / "करती क्या है" */
const WHAT_WE_DO =
  /(?<![\p{L}\p{M}])(?:मोक्ष|मोक्षा|मोक्स|मोक्श|मुक्ष|मुक्षा|मुख्य|मौका|मोका|वॉयेज|वॉयज|वोयेज|वाइस|वायस|वॉइस|कंपनी|कम्पनी|संस्था|आप|आपकी|आपका|आपलोग|moksha?|moksh|mukhya|voyage|voice|company|aap|aapki)(?:\s+\S+){0,2}\s+(?:क्या\s+(?:करती|करता|करते|करतीं)|करती\s+क्या|करते\s+क्या|करता\s+क्या|का\s+काम\s+क्या|kya\s+(?:karti|karta|karte)|karti\s+kya|karte\s+kya)(?![\p{L}\p{M}])|\bwhat\s+(?:do|does)\s+(?:you|moksha(?:\s+voyage)?|your\s+company)\s+do\b/iu;
const WHAT_WE_DO_NOTE =
  "THEY ASKED WHAT NAMO GANGE TRUST DOES (however their words came out — the name is often misheard on a call): answer exactly that, in two or three short sentences — what Namo Gange Trust is and its main services — and ask what they need. Never say you didn't understand.";
const QUICK_END_MS = 500;
// Off-topic messages are counted on the chat this long after the turn (by then it is saved there, for the alert's summary)
const OFFTOPIC_NOTE_MS = 3000;
// Whether their message is a general question (chat.offtopic isGeneralQuestion): her reply waits for it at most this long
// from the start of her turn (later, it is only counted)
const GENERAL_WAIT_MS = 1000;
/* The visitor spoke English (a whole sentence, not Hindi in Roman letters): the reply in English. The lines in her rules
   are mostly in Hindi, and she said them as written to "Can you go for a coffee with me?" (21 Nov 2026) */
const HINGLISH_SAID = /\b(?:hai|hain|kya|mujhe|mera|meri|aap|aapka|nahi|nahin|karna|karo|chahiye|batao|bataiye|kaise|kab|kahan|mein|ke|ki|ka|ko|se|ho|tha|thi|ji)\b/i;
const ENGLISH_REPLY =
  "THE VISITOR IS SPEAKING ENGLISH: reply in natural Indian English only, even where your rules give the line in Hindi (say its English, same meaning).";
/* The language they asked her to speak ("Can you speak in English?", "हिंदी में बोलो"): every reply in it until they ask
   for another, short replies ("yes", a number) too (27 Nov 2026: asked for English, she said she would stay in Hindi) */
const ASKED_ENGLISH =
  'THE VISITOR ASKED YOU TO SPEAK ENGLISH: reply in natural Indian English only, in this and every reply until they ask for another language, even when what they say is short ("yes", "ok", a number) or has Hindi words in it. Lines your rules give in Hindi: say their English, same meaning. If they have just asked, agree gladly ("Sure, I\'ll speak in English.") and carry on; never refuse or say you will keep to Hindi.';
const ASKED_HINDI =
  "THE VISITOR ASKED YOU TO SPEAK HINDI: reply in Hindi, in Devanagari, in this and every reply until they ask for another language, even when they use English words. If they have just asked, agree gladly and carry on.";
/* After a change of language, the conversation goes on where it was (11 Dec 2026: back in Hindi after Gujarati, she asked
   "बताइए, आपको किस तरह मदद चाहिए?" — the funeral at 1:30 today, already told, was forgotten) */
const SAME_CONVERSATION =
  " The conversation goes on exactly where it was: what they need and everything they already told you stays known — never ask it again or start over; if something urgent was being arranged, carry on with it.";
const ASKED_OTHER = (language: string) =>
  DIALECT_STYLE[language]
    ? `THE VISITOR ASKED YOU TO SPEAK ${language.toUpperCase()}: ${DIALECT_STYLE[language]} In this and every reply until they ask for another language, even when what they say is in Hindi. If they have just asked, agree gladly in it and carry on; never say you can't.`
    : `THE VISITOR ASKED YOU TO SPEAK ${language.toUpperCase()}: reply in ${language} as a native speaker would, in its own script, in this and every reply until they ask for another language, even when what they say is short or in Hindi or English. If they have just asked, agree gladly and carry on; never say you can't.`;
// A phone call's greeting is never cut off for longer than this (its sound lost, a checkpoint never played)
const GREETING_MAX_MS = 25000;
// Talking over her: one word heard this surely is enough to cut her off (two words, or a final one, always are)
const SURE_TO_INTERRUPT = 0.8;
// gpt-5.1 and later can skip reasoning ("none"); gpt-5 itself goes as low as "minimal"; other models take neither
/* Phone calls (AI Calling): OpenAI's priority processing, its own shorter queue — the same model and replies, ~0.3–0.5 s
   sooner and steadier (measured 20 Nov 2026), at about twice the price. Refused (the account or the model doesn't have
   it): asked again at the usual tier at once, and not tried again until the server restarts. */
let priorityRefused = false;
const withPriority = async <T>(want: boolean | undefined, open: (tier: { service_tier?: "priority" }) => Promise<T>): Promise<T> => {
  if (!want || priorityRefused) return open({});
  try {
    return await open({ service_tier: "priority" });
  } catch (error: any) {
    if (error?.status !== 400 && error?.status !== 403) throw error;
    priorityRefused = true;
    logger.warn(`Ganga pipeline: OpenAI priority processing refused (${error?.message}): the usual tier from now on`);
    return open({});
  }
};
const SPOKEN_REASONING = (/^gpt-5\.\d/.test(env.OPENAI_MODEL) ? { reasoning_effort: "none" } : /^gpt-5/.test(env.OPENAI_MODEL) ? { reasoning_effort: "minimal" } : {}) as Record<
  string,
  never
>;

/** How sure Deepgram was of these words (0–1; 1 when it doesn't say) */
const sureOf = (words: DeepgramWord[]) => (words.length ? words.reduce((sum, w) => sum + (w.confidence ?? 1), 0) / words.length : 1);
/* Two or more people talking at once in one turn (Deepgram tells their voices apart), each a few words */
const severalSpeakers = (words: DeepgramWord[]) => {
  const count = new Map<number, number>();
  for (const w of words) if (typeof w.speaker === "number") count.set(w.speaker, (count.get(w.speaker) || 0) + 1);
  return [...count.values()].filter((n) => n >= 2).length >= 2;
};
const SEVERAL_SPEAKERS =
  'SEVERAL PEOPLE ARE TALKING AT ONCE on their side, so what you heard may be mixed up. Kindly ask that one person speaks at a time — in Hindi: "ताकि कोई ज़रूरी बात छूट न जाए, क्या कोई एक व्यक्ति पहले पूरी बात बता सकते हैं?" — and answer only what was clear. Then ask who will be the main person to talk to.';

/* Added to every reply once they have told her their name in this call (and it is saved). Her rules still read "Name: not
   shared" (written when the call began): with the name heard oddly, she asked for it again two replies later (18 Nov). */
const NAME_KNOWN = (name: string) =>
  `THE VISITOR'S NAME IS KNOWN: they told you in this call ("${name}") and it is saved. Never ask for their name again; carry on with what they need.`;

// Added to every reply until the visitor has told her their name, so she asks for it before anything else
// Their answer to the question for their name was found not to be a name (chat.names): she asks again, warmly
const NOT_A_NAME_NOTE = (said: string, times = 1) =>
  `THEY WERE ASKED THEIR NAME AND ANSWERED "${said.replace(/"/g, "'")}", WHICH IS NOT TAKEN AS A NAME (an everyday word, half a sentence, a rude word or a joke): never call update_visitor with it and never call them by it. If it is a well-known person's, artist's or band's name (e.g. "सीधे मौत" / "Seedhe Maut" is a famous Hindi rap duo; a film star, a cricketer, a politician), say so lightly, kindly, in a few words ("सीधे मौत तो एक मशहूर रैप जोड़ी का नाम है।"). ${
    times <= 1
      ? 'Then ask for their own name in one short, warm line ("जी, अपना नाम बता दीजिए, ताकि मैं आपकी ठीक से मदद कर सकूँ।").'
      : times === 2
        ? 'Then ask once more, in DIFFERENT words from before (never the same line twice), lightly ("कोई बात नहीं, बस अपना असली नाम बता दीजिए, फिर आगे बढ़ते हैं।").'
        : 'Do NOT ask for their name again: say kindly that it is fine ("कोई बात नहीं, बिना नाम के भी बात करते हैं।") and help with what they need.'
  } If they asked something, help with it too. (4 Dec 2026: "जी, पहले अपना नाम बता दीजिए…" five times over.)`;
const NAME_FIRST = `REMINDER: you don't know the visitor's name yet.
- If what they just said is a real person's name, call update_visitor with it (then carry on).
- Otherwise your whole reply is one short warm line asking for their name. Don't offer help or ask what they need yet (if they asked something, just say you'll help right after).
- Hello, hi, namaste, haan, ji, ok, thanks, a question or a service is NOT a name. Never guess a name.
- Exceptions: in an urgent case (a death, urgent transport, distress) don't hold help back: one line of condolence, the helpline, offer to connect them with the team, and ask the name later. If they clearly refuse to share it, carry on without it.`;

const CHAT_TOOLS: ChatCompletionTool[] = TOOLS.map(({ name, description, parameters }) => ({
  type: "function" as const,
  function: { name, description, parameters },
}));

// A sentence ends at । ! ? … or a full stop followed by a space; very short ones ("जी।") wait for the next.
// The first part of a reply may also end at a comma, so her voice starts sooner.
// (Not a short form's full stop: "Namo Gange Wellness Pvt. Ltd. का…" was said in three parts, 27 Nov 2026)
const BOUNDARY = /(?:[।!?…]+|(?<!\b(?:Pvt|Ltd|Dr|Mr|Mrs|Ms|Smt|Shri|St|Rs|Co|Inc|vs)|पीवीटी|एलटीडी|डॉ)\.)["”')]*\s+|\n+/g;
const COMMA = /[,،]\s+/g;
const MIN_SENTENCE = 12;
const MIN_FIRST_PART = 2;
const LONGEST_SENTENCE = 180;
const LONGEST_FIRST_PART = 120;
const firstEnd = (text: string, pattern: RegExp, min: number) => {
  pattern.lastIndex = 0;
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    const end = m.index + m[0].length;
    if (text.slice(0, end).trim().length >= min) return end;
  }
  return Infinity;
};
const takeSentence = (text: string, first = false): [string, string] | null => {
  const end = Math.min(firstEnd(text, BOUNDARY, MIN_SENTENCE), first ? firstEnd(text, COMMA, MIN_FIRST_PART) : Infinity);
  if (end !== Infinity) return [text.slice(0, end).trim(), text.slice(end)];
  // A long stretch with no full stop is read in parts, at a comma or a space
  const longest = first ? LONGEST_FIRST_PART : LONGEST_SENTENCE;
  if (text.length > longest) {
    const head = text.slice(0, longest);
    const cut = Math.max(head.lastIndexOf(", "), head.lastIndexOf(" "));
    if (cut > MIN_SENTENCE) return [text.slice(0, cut + 1).trim(), text.slice(cut + 1)];
  }
  return null;
};

// A part that carries on a sentence ("Ji," → "pehle apna naam…") is written for the chat on its own, so it comes back
// capitalised: common words are put back in lower case (names are left alone)
const CARRIES_ON =
  /^(Pehle|Aap|Aapki|Aapka|Aapke|Aapko|Main|Mein|Kya|Kab|Kaise|Kahan|Hum|Hamari|Hamare|Hamara|Is|Iske|Iski|Ismein|Jismein|Jinki|Jiske|Yeh|Ye|Woh|Wo|Toh|To|Kripya|Bataiye|Batayein|Batayiye|Lekin|Aur|Par|Phir|Taaki|Taki|Jo|Jab|Agar|Abhi|Sab|Saath|Bas|Rupaye|Rupay|Se|Ka|Ki|Ke|Ko|Mein|Asthi|Antim|Pind|Shraddh|Pooja|Puja|Sewa|Seva|Package|Cremation|Service|Team|Hamari|Kuch|Koi|Bilkul|Zaroor|Shuru|Poori|Puri|Jankari|Jaankari|Madad|Sahayata|Vyavastha|Jiski|Jiska|Jisme|Jinka|Jinke|Jahan|Jaise|Yahan|Wahan|Isme|Iska|Unke|Unki|Unka)\b/;
// The previous part ended mid-sentence (a comma, or no full stop at all)
const midSentence = (before: string | undefined) => Boolean(before) && !/[.!?।…]["”')]*\s*$/u.test(before!);
const carryOn = (line: string, before: string | undefined) =>
  midSentence(before) && CARRIES_ON.test(line) ? line.charAt(0).toLowerCase() + line.slice(1) : line;

// "Are you listening / on the call?" — asked of her by name on a 3-way call
const CHECKING_ON_HER =
  /सुन\s*(?:रही|रहे|रहीं|पा)|सुनाई|(?:कॉल|लाइन|फ़ोन|फोन)\s*(?:पर|पे|में)\s*(?:हो|हैं|है)|(?:हो|हैं)\s*(?:क्या|ना)\s*[?।]?\s*$|are\s+you\s+(?:there|listening|on)|can\s+you\s+hear|listening/iu;
const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1);
// "गंगा, नोट कर लो" / "लिख लो" / "note this": something to be noted, its details come next (3-way call)
const NOTE_IT = /नोट\s*(?:कर|करो|करें|करना|कीजिए|करिए|करिये)|लिख\s*(?:लो|लीजिए|लेना|लें)|\bnote\s+(?:it|this|down|kar|karo|kariye)\b|\blikh\s+lo\b/iu;
/* Her answers when called by name on a 3-way call: fixed, and made ahead of time (madeAhead), so they come at once.
   Through Sarvam and the model they came 2–3 s after "गंगा, सुन रही हो?", and she seemed to hear late (25 Nov 2026) */
const WHEN_CALLED = {
  hi: { name: "जी, मैं सुन रही हूँ।", there: "जी, मैं कॉल पर हूँ और सुन रही हूँ।", note: "जी, बताइए, मैं नोट कर रही हूँ।" },
  en: { name: "Yes, I'm listening.", there: "Yes, I'm on the call and listening.", note: "Sure, tell me, I'm noting it down." },
} as const;
const READY_LINES = new Set<string>([...Object.values(WHEN_CALLED.hi), ...Object.values(WHEN_CALLED.en)]);
// "जी, मैं सुन रही हूँ।" takes about a second and a half: their voice in this long doesn't cut it off
const ACK_FLOOR_MS = 2200;
// After one of them, what is said next is hers to answer without her name (the details of "नोट कर लो"), for this long
const FOLLOW_UP_MS = 12000;
/* On hold for the senior, the caller changes their mind (26 Nov 2026): "मत मिलाओ" — she stops the transfer at once; a
   request for her — she asks first whether to stop connecting and help them herself */
const WAIT_STOP_NOTE = (said: string) =>
  `THE CALLER IS WAITING ON HOLD FOR THE SENIOR AND HAS JUST ASKED YOU NOT TO CONNECT THE CALL ("${said.slice(0, 120)}"). Say only, in their language: "ठीक है, मैं कॉल नहीं मिला रही, रोक देती हूँ। बताइए, मैं आपकी क्या मदद करूँ?" and call cancel_transfer in the same reply. Then help them yourself as usual.`;
const WAIT_ASK_NOTE = (said: string) =>
  `THE CALLER IS WAITING ON HOLD FOR THE SENIOR (the music is playing) and has just said: "${said.slice(0, 160)}". If it is said to you — they want something from you (an ambulance, information, you to tell them) or no longer want the call — don't stop the transfer yet: ask only, in their language, "क्या आपकी कॉल कस्टमर केयर से न मिलाऊँ, और मैं ही आपकी मदद कर दूँ?" Their answer comes next: yes ("हाँ, आप बताइए", "मत मिलाओ", "तुम ही बताओ") — say "ठीक है, मैं ही बता देती हूँ, कॉल नहीं मिला रही।", call cancel_transfer in the same reply, and then help them (for an ambulance or an emergency: 108 / 112 first); no ("नहीं, मिलाइए") — "जी, मैं आपकी कॉल जोड़ रही हूँ, कृपया लाइन पर बने रहिए।" and the waiting goes on. If it was clearly said to someone near them, not to you, say only "जी, मैं लाइन पर हूँ, आपकी कॉल जोड़ रही हूँ।" Never stop the transfer on a guess.`;
/* On hold, they ask for a call back themselves — no one is picking up (12 Dec 2026: "गंगा, callback करवा दो" again and
   again over the music, and no answer): it is noted, the ringing stops (calling.bridge stopWaiting), with or without her name */
const WAIT_CALLBACK_NOTE = (said: string) =>
  `THE CALLER IS WAITING ON HOLD FOR THE SENIOR AND HAS JUST ASKED FOR A CALL BACK INSTEAD ("${said.slice(0, 160)}") — no one has picked up yet. Call request_callback now (this phone's own number; preferred_time: "As soon as an officer is free") — the ringing stops — and say, in their language: "जी, बिल्कुल। मैं आपका कॉलबैक नोट कर रही हूँ — जैसे ही कोई अधिकारी फ्री होगा, वो तुरंत आपको इसी नंबर पर कॉल करेंगे।" Then follow what request_callback's answer tells you. Only if it was clearly said to someone near them, not to you: call no tool and say only "जी, मैं लाइन पर हूँ, आपकी कॉल जोड़ रही हूँ।"`;
// On hold, after her offer of a call back (everyone was busy): their answer is hers without her name this long
const CALLBACK_ANSWER_MS = 30_000;
const CALLBACK_ANSWER_NOTE = (said: string) =>
  `THE CALLER IS ON HOLD, AND YOU HAVE JUST OFFERED A CALL BACK BECAUSE EVERY OFFICER IS BUSY. They answered: "${said.slice(0, 160)}". A yes ("हाँ", "कर दो", "कॉलबैक कर दो", "ठीक है", "हाँ जी") — call request_callback now (this phone's number; preferred_time: as soon as an officer is free) and say only "जी, आपका कॉलबैक नोट कर लिया है — जैसे ही कोई अधिकारी फ्री होगा, वो तुरंत आपको कॉल करेंगे। धन्यवाद।" They'd rather wait ("नहीं", "मैं रुकता हूँ", "लाइन पर हूँ") — say only "जी, मैं कोशिश जारी रखती हूँ, कृपया लाइन पर बने रहिए।" and call no tool. Not clear — ask once: "क्या मैं आपका कॉलबैक करवा दूँ?"`;
// Called by name with nothing after it: her line this soon after their last word (new words cancel it)
const CALLED_END_MS = 300;
// A 3-way call: a sentence with her name and a request in it is answered this soon after it, even as others go on talking
const NAMED_TURN_CAP_MS = 1200;
// …and her short "जी।" comes this soon, so the senior and the caller know she heard (instead of FILLER_AFTER_MS)
const NAMED_FILLER_MS = 600;
/** Called by name on a 3-way call with nothing more ("गंगा?"), with "are you there?" or with "note this": which of her
    fixed lines answers it; "" when there is more to it (the model answers) */
const calledFor = (text: string): "" | keyof (typeof WHEN_CALLED)["hi"] => {
  const n = wordsOf(text).length;
  if (n <= 2) return "name";
  if (n <= 6 && NOTE_IT.test(text)) return "note";
  if (n <= 8 && CHECKING_ON_HER.test(text)) return "there";
  return "";
};
/* Words said to someone else on a 3-way call: a person called by name with "भाई" / "जी" / "सर"… ("रिशव भाई, बोल रहे
   हो?", "Rishav ji suniye"), or "सर" / "भैया" / "मैडम" on their own at the start — not to her */
const OTHER_ADDRESS =
  /^(?:(?:हेलो|हैलो|hello|हाँ|हां|haan|अरे|are|arre)\s+)?(?:(?!(?:गंगा|गङ्गा|ganga|gangaa|gunga|हाँ|हां|हा|अच्छा|ठीक|सही|नमस्ते|नमस्कार|धन्यवाद|शुक्रिया|बहुत|बिल्कुल|हम|मैं|आप|वो|haan|han|accha|acha|theek|thik|sahi|ok|okay|namaste|dhanyavaad|dhanyawad|shukriya|bahut|bilkul)(?![\p{L}\p{M}]))[\p{L}\p{M}]{2,}\s+(?:भाई|भाईसाहब|भैया|जी|सर|साहब|सर\s+जी|bhai|bhaiya|bhaisahab|ji|sir|saab|sahab)|सर|सर\s+जी|भैया|भाईसाहब|मैडम|sir|bhaiya|madam|ma'am)(?![\p{L}\p{M}])/iu;
const toSomeoneElse = (text: string) => OTHER_ADDRESS.test(wordsOf(text).join(" "));
/** Her fixed Hindi lines made now, in the voice in use (the agent's, on a phone call), and kept: said later at once */
const madeAhead = () => {
  for (const line of Object.values(WHEN_CALLED.hi)) void synthesize(forSpeech(line), new AbortController().signal, true);
};
const isEcho = (heard: string, said: string) => {
  const words = wordsOf(heard);
  if (!words.length || !said) return false;
  const hers = new Set(wordsOf(said));
  return words.filter((w) => hers.has(w)).length / words.length >= ECHO_SHARE;
};

/** OpenAI wants each tool's result right after the call that asked for it (results that never came are filled in) */
const tidy = (history: ChatCompletionMessageParam[]): ChatCompletionMessageParam[] => {
  const out: ChatCompletionMessageParam[] = [];
  const placed = new Set<number>();
  history.forEach((message, i) => {
    if (message.role === "tool") return;
    out.push(message);
    if (message.role !== "assistant" || !message.tool_calls?.length) return;
    for (const call of message.tool_calls) {
      const at = history.findIndex((t, j) => j > i && !placed.has(j) && t.role === "tool" && t.tool_call_id === call.id);
      if (at >= 0) {
        placed.add(at);
        out.push(history[at]);
      } else out.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ ok: false, note: "no result" }) });
    }
  });
  return out;
};

type Reply = { id: string; itemId: string; abort: AbortController; spoken: string; startedAt: number };
type DeepgramWord = { confidence?: number; start?: number; end?: number; speaker?: number; word?: string; punctuated_word?: string };

/** What a call talks through: the website's WebSocket, or a phone line made to look like one (AI Calling) */
export interface CallSocket {
  readonly readyState: number;
  send(data: string | Buffer): void;
  on(event: "message", listener: (data: RawData, isBinary: boolean) => void): unknown;
  on(event: "close", listener: () => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
}

class PipelineCall {
  private history: ChatCompletionMessageParam[];
  private userItems = new Map<string, ChatCompletionMessageParam>();
  private stt: WebSocket | null = null;
  private sttRetries = 0;
  private lastAudioAt = 0;
  private keepAlive: ReturnType<typeof setInterval>;
  private closed = false;
  // What the visitor is saying now
  private heardItem = "";
  private heardParts: string[] = [];
  private heardWords: DeepgramWord[] = [];
  // The website's call: whose voice is the visitor's (chat.speakers)
  private voices = new VisitorVoice();
  private heardOverGanga = false;
  /* Her "जी, मैं सुन रही हूँ।" to "गंगा, सुन रही हो?" is said whole (28 Nov 2026: their next words, coming at once, cut
     it off, and it seemed she wasn't listening): till then their voice doesn't stop her — she answers it right after */
  private floorUntil = 0;
  // The visitor's sound since the current Deepgram stream began (the last minute of it), by stream time, so each
  // finished sentence can be written down again by Sarvam; where the sentence being heard began
  private recorded: { at: number; data: Buffer }[] = [];
  private streamSeconds = 0;
  private heardFrom = 0;
  // Finished sentences are written down one after another, so they reach the conversation in the order they were said
  private commits = Promise.resolve();
  // The language Sarvam heard the visitor speak ("pa", "hi"…)
  private heardLanguage = "";
  // The phone network's hold announcement heard: its pieces until then aren't the caller's (CARRIER_QUIET_MS)
  private carrierQuietUntil = 0;
  // How many of her lines have asked their name (ASKS_FOR_NAME)
  private nameAsks = 0;
  // A phone call: the name she heard, waiting for their yes ("आपका नाम नीला ही है न?"), and her question after it
  private nameConfirmFor = "";
  private afterNameConfirm: { hi: string; en: string } | null = null;
  // The office's whole address said in this call: said again only when they ask for it (ASKS_ADDRESS)
  private addressSaid = false;
  // They said no to her offer of the senior: not offered again on its own (URGENT_NOTE), only when they ask
  private teamDeclined = false;
  // A long call: when it began, and her offers of the team in it (LONG_CALL_TEAM) — the last asked for, and made
  private openedAt = Date.now();
  private teamOffers = 0;
  private teamOfferAt = 0;
  private teamOfferAsked = false;
  // Her "one person at a time, please" asked once in this call already (SEVERAL_SPEAKERS)
  private severalAsked = false;
  // Her question for the topic: how often their answer was waited for (TOPIC_WAITS), for which line of hers
  private topicWaits = 0;
  private topicWaitFor = "";
  // Their last turn's voice on the phone ("faint", "unclear", or ""), and how often / when she asked them to speak up
  private voiceQuality: "" | "faint" | "unclear" = "";
  private louderAsks = 0;
  private louderAt = 0;
  // Her fixed line hands the call to the team (the AI is down, they asked for a person): the transfer follows it, about this
  private transferAfterLine = false;
  private transferTopicNext = "";
  // A regional language heard: which, and how many turns running (REGIONAL_TO_SWITCH); whether they asked for Hindi
  private regionalHeard = "";
  private regionalTimes = 0;
  private hindiAsked = false;
  // When the visitor's last turn ended (for the timings in the log)
  private finishedAt = 0;
  private turnTimer: ReturnType<typeof setTimeout> | undefined;
  // The words Deepgram isn't sure of yet: the fallback end of their turn only moves on when these change
  private lastInterim = "";
  private lastInterimWords: DeepgramWord[] = [];
  // The sound up to here (stream seconds) belongs to turns already ended: Deepgram's words for it are not heard again
  private heardUntil = 0;
  // When their voice was last in the sound (stream seconds)
  private lastVoiceAt = 0;
  // Their name as heard in this turn (the website was told it): her answer saves and says this one
  private heardName = "";
  // A 3-way call: until when words without her name are hers to answer (just after her line to "गंगा, नोट कर लो")
  private followUpUntil = 0;
  // A 3-way call: the caller is on hold while the senior is rung (the bridge says so: pipeline.waiting)
  private waitingForSenior = false;
  // On hold, she has just offered a call back (everyone was busy): until when their answer is hers without her name
  private callbackOfferUntil = 0;
  // This turn's words as Deepgram heard them, their embedding being made meanwhile (an approved answer is found by it)
  private turnHeard = "";
  // Their words, for the team's script for a feeling in them (AI Training → Emotions): its embedding made at once
  private feelingsHeard = "";
  // No new words for a moment: their turn is over (quietEnd); Deepgram has been asked for its final words
  private quietTimer: ReturnType<typeof setTimeout> | undefined;
  // A 3-way call: the end of a turn with her name in it, which later words don't put off (NAMED_TURN_CAP_MS)
  private namedTimer: ReturnType<typeof setTimeout> | undefined;
  private finalizing = false;
  // Their name was just asked (the website's intro video): a word or two in answer is taken as a name more readily
  private nameAsked = false;
  // "Is this only a name?" answers, by text; whether the website has been told their name (pipeline.name)
  private nameChecks = new Map<string, Promise<boolean | null>>();
  private nameTold = false;
  // Their words sounded unfinished: waiting a moment for the rest (see finishUtterance)
  private waitingForMore = false;
  // Their last words in the conversation, and when they went in (two parts of one sentence become one turn)
  private lastTurn: { message: ChatCompletionUserMessageParam; at: number } | null = null;
  // Words joined to their previous turn, by item: where in it they start (taken out again if the website drops them)
  private joined = new Map<string, { message: ChatCompletionUserMessageParam; at: number; part: string }>();
  // Ganga's reply being made, and whether the browser is still playing her voice
  private reply: Reply | null = null;
  private playing = false;
  private lastSaid = "";
  // update_visitor calls she has already answered herself (her line to their name): no second reply once they are saved
  private answered = new Set<string>();
  private replyGiven = false;
  /* The call now was tried in this call and couldn't be placed (the WhatsApp OTP couldn't be sent, no one free…): not
     offered again (27 Nov 2026: right after "पुष्टि नहीं हो पाई" she offered it again, and again on their "हाँ") */
  private callNowOff = false;
  // …or they said no to it: not offered again either
  private callNowDeclined = false;
  // …or chose the call back to her two-way offer, or asked for one themselves: not offered either
  private choseCallBack = false;
  // …or chose the call now: remembered until it is placed, so call_me_now stays hers on the turns after (their topic, their number)
  private choseCallNow = false;
  // Whether she knows the visitor's name; how she may write it ("Vansh", "वंश"); her replies since she last said it
  private named: boolean;
  private nameForms: string[] = [];
  // How often their answer to the question for their name wasn't one; after the third she carries on without it
  private notNameTimes = 0;
  private nameDropped = false;
  private repliesSinceName = NAME_GAP;
  /** Off-topic turns in this call so far: the second time, her firmer line (chat.offtopic offTopicReply) */
  private offTopicTurns = 0;
  // Her closing line for obscene words on a phone call: the call ends once it has been said (closeForObscene)
  private endAfterLine = false;
  /* The website's call: the chat's off-topic messages when the call began (abusive ones left out), so its steps — a brief
     answer, then no answer, then the pause — go on from the typed chat's (chat.offtopic offTopicStep) */
  private offTopicBase: Promise<number> = Promise.resolve(0);
  // The name they told her in this call (update_visitor), for NAME_KNOWN
  private givenName = "";
  /* The website's intro video is talking (pipeline.intro): the call listens from its start, so a name said while it is
     still talking is heard (18 Nov: the call began only after the video, ~3 s after it asked, and a name said meanwhile
     was lost). Its voice through their speakers is her own (echo); their name is answered at once (the website ends
     the video for it); anything else waits until it has asked their name, so two voices never overlap. */
  private introPlaying = false;
  /* A phone call's greeting (wholeGreeting): said to its end. Words over it ("hello? hello?", someone in the room) neither
     cut it off nor become a turn: they are let go of, and she listens from its end, when it has asked their name (21 Nov
     2026: a "hello" over it stopped her mid-introduction). At most GREETING_MAX_MS, whatever happens to its sound. */
  private greetingOn = false;
  /* A phone call: how loud the caller's own voice was in their last turns (speechLevel). Sound much quieter than that —
     a TV, people talking nearby, traffic — is not them: it neither stops her nor gets an answer (backgroundBelow) */
  private callerLevels: number[] = [];
  private greetingHeard = false;
  private greetingTimer?: NodeJS.Timeout;
  /* On hold (the website's Hold button): no reply is started until it is off. Their words just before Hold were still
     being written down and got an answer, said while the call was on hold (19 Nov 2026, 16:08: Hold ~16:07:58, a
     reply written at 16:08:02). They stay in the conversation, for when the call carries on. */
  private onHold = false;
  // Her last answer, written on their screen instead of said (ON_SCREEN): read out as it is if they ask to hear it
  private lastShown = "";
  // Her last words were the offer to say it aloud (ON_SCREEN): a bare yes now asks to hear it (YES_TO_HEAR)
  private offeredAloud = false;
  private answerAfterIntro = false;

  private ws: CallSocket;
  private sessionId: string;
  private close: () => void;
  // For this call only: more tools (a phone call's transfer_to_team); how soon a turn ends without a sentence end
  private options: PipelineOptions;

  constructor(ws: CallSocket, sessionId: string, instructions: string, name: string, close: () => void, options: PipelineOptions = {}) {
    this.ws = ws;
    this.sessionId = sessionId;
    this.close = close;
    this.options = options;
    this.history = [{ role: "system", content: instructions }];
    // Her Hindi short lines, made once while the server runs (in the background: nothing waits for them)
    if (!linesMade) {
      linesMade = true;
      for (const line of [...FILLERS.hi.ask, ...FILLERS.hi.tell, ...CHECKING.hi]) void synthesize(forSpeech(line), new AbortController().signal, true);
    }
    // Her "जी, मैं सुन रही हूँ।" and the rest, in this call's voice (made once per voice; a phone call's is the agent's)
    madeAhead();
    this.named = Boolean(name);
    if (name) this.learnName(name);
    if (options.website)
      this.offTopicBase = Chat.findOne({ sessionId })
        .select({ offTopic: 1 })
        .lean<any>()
        .then((chat) => offTopicSoFar(chat))
        .catch(() => 0);
    this.openStt();
    this.keepAlive = setInterval(() => {
      if (this.stt?.readyState === WebSocket.OPEN && Date.now() - this.lastAudioAt > KEEP_ALIVE_MS) this.stt.send(JSON.stringify({ type: "KeepAlive" }));
    }, KEEP_ALIVE_MS);
    ws.on("message", (data, isBinary) => (isBinary ? this.audio(data) : this.command(data)));
    ws.on("close", () => this.shutDown());
    ws.on("error", (error) => logger.warn(`Ganga pipeline: socket error: ${error.message}`));
  }

  private emit(event: object) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(event));
  }

  private talking() {
    return Boolean(this.reply) || this.playing || this.introPlaying;
  }

  private recentlySaid() {
    return `${this.reply?.spoken || ""} ${this.lastSaid}`;
  }

  /** The visitor's first name, as given and as she writes it in Devanagari ("Vansh" → "वंश") */
  // Her short lines: one she hasn't used in her last two
  private recentLines: string[] = [];
  // Her replies since one began with a short line (or "एक मिनट, मैं देख लेती हूँ।"): see REPLIES_WITHOUT_SHORT_LINE
  private repliesSinceShortLine = REPLIES_WITHOUT_SHORT_LINE;
  private pick(lines: string[]) {
    const fresh = lines.filter((line) => !this.recentLines.includes(line));
    const from = fresh.length ? fresh : lines;
    const line = from[Math.floor(Math.random() * from.length)];
    this.recentLines = [line, ...this.recentLines].slice(0, 2);
    return line;
  }

  private learnName(name: string) {
    const first = name.trim().split(/\s+/)[0];
    if (!first || this.nameForms.includes(first)) return;
    // A new name (their real one after a joke one) replaces the old: never said again (4 Dec 2026: "Seedhe ji" after they
    // said "Rohit Sharma")
    this.nameForms = [first];
    if (/[a-z]/i.test(first))
      void forVoice(first).then((written) => {
        const form = written.replace(/[।.!,]+$/u, "").trim();
        if (form && !this.nameForms.includes(form)) this.nameForms.push(form);
      });
  }

  /* Her name for them, now and then: in a reply allowed to have it (none in her last NAME_GAP replies), the first time
     stays; otherwise it is taken out, even when the model wrote it ("वंश जी, अंतिम संस्कार…" → "अंतिम संस्कार…"). Someone
     of the same name she speaks about ("डेवलपर वंश चौधरी जी ने बनाया", "वंश जी का") is not them, and stays. */
  private nameFilter(allowed: boolean) {
    let said = false;
    return {
      said: () => said,
      apply: (written: string) => {
        // ("[नाम] जी" from a line of the manual: their name in it, or taken out — 28 Nov 2026)
        const sentence = fillName(written, { hi: this.nameForms.find((f) => /[ऀ-ॿ]/.test(f)), en: this.nameForms.find((f) => /[a-z]/i.test(f)) });
        const name = namePattern(this.nameForms);
        if (!name || !name.test(sentence)) return sentence;
        if (allowed && !said) {
          said = true;
          return sentence;
        }
        const out = sentence
          .replace(
            new RegExp(
              `\\s*${name.source}(?:\\s+[\\p{L}\\p{M}]+)?\\s+(?:ji|jee|जी)(?![\\p{L}\\p{M}])(?!\\s*(?:ने|का|की|के|को|से|द्वारा|ne|ka|ki|ke|ko|se)(?![\\p{L}\\p{M}]))\\s*[,،]?`,
              "giu"
            ),
            " "
          )
          .replace(new RegExp(`^\\s*${name.source}\\s*[,،]`, "iu"), "")
          .replace(/^\s*[,،]\s*/u, "")
          .replace(/\s+([,،।.?])/gu, "$1")
          .replace(/\s{2,}/g, " ")
          .trim();
        return out.charAt(0).toUpperCase() + out.slice(1);
      },
    };
  }

  /* ── Hearing: Deepgram live ── */

  private openStt() {
    // A new Deepgram stream counts its time from zero again
    this.heardUntil = 0;
    this.recorded = [];
    this.streamSeconds = 0;
    const params = new URLSearchParams({
      model: env.DEEPGRAM_STT_MODEL,
      language: env.DEEPGRAM_STT_LANGUAGE,
      encoding: "linear16",
      sample_rate: "16000",
      channels: "1",
      interim_results: "true",
      smart_format: "true",
      punctuate: "true",
      endpointing: String(this.options.endpointingMs ? Math.min(this.options.endpointingMs, endpointingMs()) : endpointingMs()),
      utterance_end_ms: "1000",
      vad_events: "true",
      ...(this.options.diarize ? { diarize: "true" } : {}),
    });
    const stt = new WebSocket(`wss://api.deepgram.com/v1/listen?${params}`, { headers: { Authorization: `Token ${env.DEEPGRAM_API_KEY}` } });
    this.stt = stt;
    stt.on("open", () => {
      this.sttRetries = 0;
    });
    stt.on("message", (data) => this.heard(data));
    stt.on("error", (error) => logger.warn(`Ganga pipeline: Deepgram error: ${error.message}`));
    stt.on("close", (code, reason) => {
      if (this.stt !== stt) return;
      this.stt = null;
      if (this.closed) return;
      if (this.sttRetries++ < STT_RETRIES) {
        logger.warn(`Ganga pipeline: Deepgram closed (${code} ${String(reason)}), reconnecting`);
        setTimeout(() => !this.closed && this.openStt(), 500);
      } else {
        logger.error(`Ganga pipeline: Deepgram keeps closing (${code} ${String(reason)}), ending the call`);
        this.close();
      }
    });
  }

  private audio(data: RawData) {
    this.lastAudioAt = Date.now();
    if (this.stt?.readyState !== WebSocket.OPEN) return;
    const chunk = data as Buffer;
    this.stt.send(chunk);
    this.recorded.push({ at: this.streamSeconds, data: chunk });
    this.streamSeconds += chunk.length / 32000; // 16 kHz, 16-bit
    // Their voice in it (the website lets through only their voice, turned up; silence otherwise): when it last was
    if (levelOf(chunk) >= VOICE_LEVEL) this.lastVoiceAt = this.streamSeconds;
    while (this.recorded.length && this.streamSeconds - this.recorded[0].at > RECORDED_SECONDS) this.recorded.shift();
  }

  /** The sound of the sentence that began at `from` (stream seconds), with a little before it */
  /** A phone call: whether this sound is much quieter than the caller's own voice (background, not them). `learn`: a turn
      that is theirs teaches the level of their voice */
  private isBackground(sound: Buffer, text: string, learn = true) {
    const below = this.options.backgroundBelow;
    // (not in a 3-way call: the caller and the senior come at different levels, and both are meant)
    if (!below || !sound.length || this.options.onlyWhenNamed) return false;
    const level = speechLevel(sound);
    const heard = [...this.callerLevels].sort((a, b) => a - b);
    const usual = heard.length ? heard[Math.floor(heard.length / 2)] : 0;
    if (usual && level < usual * below && wordsOf(text).length <= MOST_BACKGROUND_WORDS) {
      logger.info(`Ganga pipeline: background sound, not the caller (level ${level.toFixed(3)}, their voice ${usual.toFixed(3)}): "${text.slice(0, 40)}"`);
      return true;
    }
    if (learn) {
      this.callerLevels.push(level);
      if (this.callerLevels.length > 6) this.callerLevels.shift();
    }
    return false;
  }

  private soundFrom(from: number) {
    const start = Math.max(from - 0.4, this.streamSeconds - MAX_SENTENCE_SECONDS);
    return Buffer.concat(this.recorded.filter((c) => c.at >= start).map((c) => c.data));
  }

  private heard(data: RawData) {
    let msg: any;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    if (msg?.type === "SpeechStarted") {
      this.emit({ type: "input_audio_buffer.speech_started" });
      return;
    }
    if (msg?.type === "UtteranceEnd") {
      this.finishUtterance(false, "utterance end");
      return;
    }
    if (msg?.type !== "Results") return;
    const alt = msg.channel?.alternatives?.[0];
    // Deepgram's answer to the Finalize asked for in quietEnd: the end of their turn
    const finalized = Boolean(msg.from_finalize) || (this.finalizing && Boolean(msg.is_final));
    /* Words of sound a turn has already been made of (it ended on Deepgram's words before they were final, see quietEnd)
       are not said again: Deepgram's final words for that sound came a moment later, often different ("चारू" → "रूप"),
       cut her off as "the visitor talked over her" and were answered as a turn of their own; a name came 3 times (18 Nov) */
    const allWords = (alt?.words as DeepgramWord[]) || [];
    if (this.greetingOn) {
      const lastEnd = allWords.reduce((most, w) => Math.max(most, w.end ?? 0), 0);
      if (lastEnd) this.heardUntil = Math.max(this.heardUntil, lastEnd);
      return;
    }
    const newWords = allWords.filter((w) => (w.start ?? w.end ?? Infinity) >= this.heardUntil);
    if (allWords.length && !newWords.length) {
      if ((msg.speech_final || finalized) && this.heardItem) this.finishUtterance(false, msg.speech_final ? "speech final" : "finalized");
      return;
    }
    const text =
      newWords.length < allWords.length ? newWords.map((w) => w.punctuated_word || w.word || "").join(" ").trim() : String(alt?.transcript || "").trim();
    if (!text) {
      if (msg.speech_final || finalized) this.finishUtterance(false, msg.speech_final ? "speech final" : "finalized");
      return;
    }
    // A noise heard as a word or two that Deepgram isn't sure of (a TV, people talking nearby): not them (phone)
    const resultWords = newWords;
    if (
      this.options.minConfidence &&
      resultWords.length <= 3 &&
      sureOf(resultWords) < this.options.minConfidence &&
      // (her name in a 3-way call — "गंगा?" alone — is never taken for a noise: a name is often heard less surely)
      !this.options.onlyWhenNamed?.test(text)
    ) {
      if (msg.speech_final && this.heardParts.length) this.finishUtterance(false, "speech final");
      return;
    }
    if (this.talking()) {
      // Her own voice coming back through the visitor's speakers: not them
      if (isEcho(text, this.recentlySaid())) return;
      // The visitor talks over Ganga: she stops and listens. Not for "हाँ", "जी", "हम्म" alone: they are listening, and
      // she carries on (in the calls tested they cut her off in mid-sentence). At their first word Deepgram is sure of
      // ("रुकिए", "सुनिए", "wait"), not two: the website has already held her voice the moment theirs came (barge-in),
      // and this tells it to drop the rest of her reply and answer them
      if (
        !isListeningWord(text) &&
        // (not while she says "जी, मैं सुन रही हूँ।": floorUntil)
        Date.now() >= this.floorUntil &&
        (msg.is_final || wordsOf(text).length >= 2 || (resultWords.length > 0 && sureOf(resultWords) >= SURE_TO_INTERRUPT)) &&
        // (sound much quieter than the caller's voice — a TV, people nearby — doesn't stop her: phone calls)
        !this.isBackground(this.soundFrom(this.streamSeconds - 0.8), text, false)
      ) {
        logger.info(`Ganga pipeline: the visitor talked over her (${wordsOf(text).length} words${msg.is_final ? ", final" : ""}): she stops and listens`);
        this.heardOverGanga = true;
        this.interrupt();
      }
    }
    if (!this.heardItem) {
      this.heardItem = `item_${randomUUID()}`;
      this.heardFrom = Number(msg.start) || Math.max(0, this.streamSeconds - 2);
      this.emit({ type: "conversation.item.added", item: { id: this.heardItem, type: "message", role: "user", content: [{ type: "input_audio" }] } });
    }
    if (msg.is_final) {
      this.heardParts.push(text);
      this.heardWords.push(...resultWords);
    }
    /* Still speaking: the fallback end of their turn moves on (it only runs once Deepgram is sure of some words), but only
       for new words. A TV or a murmur that Deepgram keeps hearing as the same few words held turns open for 5–7 s. */
    const fresh = msg.is_final || text !== this.lastInterim;
    this.lastInterim = msg.is_final ? "" : text;
    this.lastInterimWords = msg.is_final ? [] : resultWords;
    const soFar = [...this.heardParts, msg.is_final ? "" : text].join(" ").trim();
    // Their answer to the website's question for their name, so far ("चारू", "मेरा नाम चारू")
    const nameAnswer = fresh ? this.nameAnswer(soFar) : "";
    // Their name heard in Roman letters ("Charu"): its Devanagari form for her reply ("ठीक है चारू जी") made now, while
    // they are still speaking
    if (nameAnswer && /[a-z]/i.test(nameAnswer)) void forVoice(nameAnswer.split(/\s+/)[0]).catch(() => "");
    if (fresh) {
      this.waitingForMore = false;
      // Going on after the Finalize: not the end of their turn yet
      if (!msg.is_final) this.finalizing = false;
      clearTimeout(this.turnTimer);
      const sentenceEnd = msg.is_final && SENTENCE_DONE.test(text);
      // Called by name on a 3-way call ("गंगा?", "गंगा, सुन रही हो?"): her fixed line comes soon after
      const called = msg.is_final && Boolean(this.options.onlyWhenNamed?.test(soFar)) && calledFor(soFar) !== "";
      if (this.heardParts.length)
        this.turnTimer = setTimeout(
          () => this.finishUtterance(false, called ? "called by name" : sentenceEnd ? "sentence end" : "fallback"),
          called ? CALLED_END_MS : sentenceEnd ? QUICK_END_MS : this.options.turnEndMs || turnEndFallbackMs()
        );
      /* A 3-way call: everyone is on one line, so the turn used to end only once the whole line went quiet — "गंगा, ये
         नोट कर लो…" and the senior went on talking to the caller, and she answered seconds later (26 Nov 2026). Once a
         sentence with her name in it is complete, she answers within NAMED_TURN_CAP_MS, whoever goes on talking. */
      if (msg.is_final && !called && !this.namedTimer && this.options.onlyWhenNamed?.test(text))
        this.namedTimer = setTimeout(() => {
          this.namedTimer = undefined;
          this.finishUtterance(false, "called by name (with a request)");
        }, NAMED_TURN_CAP_MS);
      // …and the quiet end, which doesn't wait for Deepgram to be sure of their words (sooner after a name: it is whole)
      clearTimeout(this.quietTimer);
      this.quietTimer = setTimeout(() => this.quietEnd(), nameAnswer ? NAME_CHECK_EVERY_MS : this.options.quietEndMs || QUIET_END_MS);
    }
    // Everything heard so far (the last words may still change), so the chat shows it word by word as they speak
    this.emit({ type: "pipeline.heard", item_id: this.heardItem, text: soFar });
    if (msg.speech_final || finalized) this.finishUtterance(false, msg.speech_final ? "speech final" : "finalized");
  }

  /** Their words answer the website's question for their name: the name, said plainly ("मेरा नाम चारू है") or alone
      ("चारू"); "" for anything else, and once their name is known */
  // (a quick look, without the model, so their turn ends and the video makes way at once; words that are no one's name
  // are left out: "सर", "पापा", "हाँ जी", everyday and rude words, half a sentence — chat.names. A bare answer is then
  // confirmed by the model before it is saved: see bareName)
  private nameAnswer(text: string) {
    if (!this.nameAsked || this.named) return "";
    // In Devanagari even when Deepgram wrote it in another Indian script ("చారు" → "चारु")
    const said = toDevanagariLetters(text);
    const alone = nameAlone(said);
    // (her own name alone, "गंगा…", is them calling her; said as "मेरा नाम गंगा है" it is theirs)
    const name = nameSaid(said) || (alone && !isBotName(alone) ? alone : "");
    return name && !notAName(name) ? name : "";
  }

  /** A name they gave as a bare answer (not "मेरा नाम … है"): the model's check of it starts now, while their words
      are written down, so it is ready when she answers (2 Dec 2026: "हवस", "किंग", "हमको एक" were saved as names) */
  private bareName(text: string, name: string) {
    return name && !nameSaid(toDevanagariLetters(text)) ? name : "";
  }

  /** Whether `text` is only a person's name: the model is asked once per text (the answer is shared by the early look
      at Deepgram's words and her reply), within its time (chat.names); null when it didn't answer in time */
  private isOnlyName(text: string): Promise<boolean | null> {
    const known = this.nameChecks.get(text);
    if (known) return known;
    const check = nameByModel(text, { justAsked: this.nameAsked, sessionId: this.sessionId });
    this.nameChecks.set(text, check);
    if (this.nameChecks.size > 20) this.nameChecks.delete(this.nameChecks.keys().next().value as string);
    return check;
  }

  /** Her warning for abusive words, counted on the server (chat.abuse); the fourth closes the chat: the website ends the
      call once her closing line has been heard (said: she said it herself) */
  /** Off-topic messages in this call, counted on its chat (and the developers' alert) once the turn is saved there */
  private noteOffTopicLater(kinds: OffTopicKind[], countGeneral: boolean) {
    setTimeout(() => void noteOffTopic(this.sessionId, kinds, { countGeneral }), OFFTOPIC_NOTE_MS);
  }

  /** Off-topic past the number allowed (her pause line said): this browser's chat is paused for the minutes set, as the
      typed chat's is, and the website ends the call once her line has been heard (pipeline.warned, blocked) */
  private async pauseForOffTopic() {
    const { after, minutes } = offTopicBlockSettings();
    try {
      const blockedFor = await blockChatFor(this.options.abuseIp!, this.sessionId, minutes);
      logger.info(`Ganga pipeline: off-topic past the ${after} allowed — chat ${this.sessionId} paused for ${minutes} minutes, the call ends`);
      if (!this.closed) this.emit({ type: "pipeline.warned", strikes: 0, blocked: true, blockedFor, said: true });
    } catch (error: any) {
      logger.warn(`Ganga pipeline: couldn't pause the chat for off-topic messages (${this.sessionId}): ${error?.message}`);
    }
  }

  /* Sexual or obscene words heard (chat.obscene): her one fixed line, then the website's chat closes for 24 hours at
     once (no warnings) — the website ends the call once the line has been heard; a phone call ends after it */
  private async closeForObscene(heard: string) {
    const lang = obsceneLanguage(heard);
    const website = Boolean(this.options.abuseIp);
    logger.info(`Ganga pipeline: obscene / sexual words heard — ${website ? "the chat closes for 24 hours" : "the call ends"}, no warnings`);
    this.endAfterLine = !website && Boolean(this.options.endOnAbuseClosing);
    void this.respond(website ? OBSCENE_CLOSING[lang] : OBSCENE_CALL_CLOSING[lang]);
    // (a phone call: noted on its chat too, and the developers' alert)
    if (!website) return this.noteOffTopicLater(["abuse"], false);
    try {
      const blockedFor = await blockNow(this.options.abuseIp!, this.sessionId);
      this.noteOffTopicLater(["abuse"], false);
      if (!this.closed) this.emit({ type: "pipeline.warned", strikes: 0, blocked: true, blockedFor, said: true });
    } catch (error: any) {
      logger.warn(`Ganga pipeline: couldn't close the chat for obscene words (${this.sessionId}): ${error?.message}`);
    }
  }

  private async countWarning(said: string, heard: string) {
    try {
      // The warning that blocks (the fourth) only for a message abusive itself, not for "ok" or "sorry" after three
      if ((await warningsIn(this.options.abuseIp!, this.sessionId)) >= STRIKES_TO_BLOCK - 1 && !(await reallyAbusive(heard))) {
        logger.info("Ganga pipeline: after three warnings, what they said isn't abusive: not counted, not blocked");
        return;
      }
      const strike = await addStrike(this.options.abuseIp!, this.sessionId);
      logger.info(`Ganga pipeline: her warning for abusive words counted (${strike.blocked ? "blocked" : `${strike.strikes} of 3`})`);
      // (an off-topic message for the developers' alert too)
      this.noteOffTopicLater(["abuse"], false);
      if (!this.closed) this.emit({ type: "pipeline.warned", strikes: strike.strikes, blocked: strike.blocked, blockedFor: strike.blockedFor, said: CLOSING_SAID.test(said) });
    } catch (error: any) {
      logger.warn(`Ganga pipeline: couldn't count a warning (${this.sessionId}): ${error?.message}`);
    }
  }

  /** Tells the website their name has been heard (pipeline.name), once: as soon as Deepgram's words are their answer to
      its video's question, while Sarvam writes them down again and her reply is made, so the video makes way at once
      (it waited for her whole line to the name and its saving, ~5 s, 18 Nov) */
  private tellName(name: string) {
    if (this.nameTold || this.closed) return;
    this.nameTold = true;
    logger.info("Ganga pipeline: their name heard: the website is told at once");
    this.emit({ type: "pipeline.name", name });
  }

  /* No new words for QUIET_END_MS: their turn is over. Words Deepgram isn't sure of yet are asked for at once (Finalize)
     rather than waited for; if they don't come back in time, what it had heard so far is taken. */
  private quietEnd() {
    if (!this.heardItem || this.waitingForMore) return;
    /* Their name in answer to the website's question, once their voice has stopped (see NAME_SILENCE_MS): Deepgram's
       complete words for it, asked for at once (Finalize: its final words come back in ~0.1–0.3 s, and end their turn in
       heard, "finalized"), not its guess so far. With Sarvam out of credits (18 Nov, 16:30) its guess was all there was,
       and a name was taken half heard. If the final words don't come in FINALIZE_WAIT_MS, the guess is taken. */
    if (this.nameAnswer([...this.heardParts, this.lastInterim].join(" ").trim())) {
      const quietMs = (this.streamSeconds - this.lastVoiceAt) * 1000;
      if (quietMs >= NAME_SILENCE_MS) {
        if (this.lastInterim && this.stt?.readyState === WebSocket.OPEN) {
          if (!this.finalizing) {
            this.finalizing = true;
            this.stt.send(JSON.stringify({ type: "Finalize" }));
          }
          this.quietTimer = setTimeout(() => this.finishUtterance(false, "quiet after their name, not finalized"), FINALIZE_WAIT_MS);
          return;
        }
        this.finishUtterance(false, "quiet after their name");
        return;
      }
      // Still speaking (the rest of their name, "नाम से"…): looked at again in a moment
      this.quietTimer = setTimeout(() => this.quietEnd(), NAME_CHECK_EVERY_MS);
      return;
    }
    if (this.lastInterim && !this.finalizing && this.stt?.readyState === WebSocket.OPEN) {
      this.finalizing = true;
      this.stt.send(JSON.stringify({ type: "Finalize" }));
      this.quietTimer = setTimeout(() => this.finishUtterance(false, "quiet, not finalized"), FINALIZE_WAIT_MS);
      return;
    }
    this.finishUtterance(false, "quiet");
  }

  /** The visitor has finished: what they said goes into the chat and Ganga answers. `force`: no more waiting for the rest;
      `why`: what ended their turn (in the log) */
  private finishUtterance(force = false, why = "") {
    clearTimeout(this.namedTimer);
    this.namedTimer = undefined;
    if (!this.heardItem) {
      clearTimeout(this.turnTimer);
      clearTimeout(this.quietTimer);
      return;
    }
    // Words Deepgram wasn't sure of yet count too (the end of their turn didn't wait for it)
    const pending = this.lastInterim;
    const text = [...this.heardParts, ...(pending ? [pending] : [])].join(" ").trim();
    /* It stops on a word a sentence doesn't end on, or in the middle of a number: they have paused, not finished. A
       moment more for the rest (new words cancel the wait, see heard); then their turn ends whatever they said. */
    if (!force && text) {
      if (this.waitingForMore) return;
      // Her question for what the call is about: their answer may come in pieces — a moment more for the rest
      if (!this.options.website && TOPIC_ASKED.test(this.lastSaid)) {
        if (this.topicWaitFor !== this.lastSaid) {
          this.topicWaitFor = this.lastSaid;
          this.topicWaits = 0;
        }
        if (this.topicWaits < TOPIC_WAITS) {
          this.topicWaits += 1;
          logger.info(`Ganga pipeline: their answer to what the call is about: waiting ${TOPIC_WAIT_MS} ms for the rest`);
          this.waitingForMore = true;
          clearTimeout(this.turnTimer);
          this.turnTimer = setTimeout(() => this.finishUtterance(true, "after their topic"), TOPIC_WAIT_MS);
          return;
        }
      }
      const awaited = digitsAwaited(this.lastSaid);
      const said = awaited ? digitsSaid(text) : 0;
      const someDigits = said > 0 && said < awaited;
      const unfinished = someDigits ? "number" : soundsUnfinished(text);
      if (unfinished) {
        const wait = someDigits ? DIGITS_WAIT_MS : unfinished === "number" ? NUMBER_WAIT_MS : UNFINISHED_WAIT_MS;
        logger.info(`Ganga pipeline: their words sound unfinished (${unfinished}): waiting ${wait} ms more`);
        this.waitingForMore = true;
        clearTimeout(this.turnTimer);
        this.turnTimer = setTimeout(() => this.finishUtterance(true, "after waiting for the rest"), wait);
        return;
      }
    }
    clearTimeout(this.turnTimer);
    clearTimeout(this.quietTimer);
    this.waitingForMore = false;
    this.finalizing = false;
    const words = [...this.heardWords, ...(pending ? this.lastInterimWords : [])];
    /* The sound of this turn, up to now, is used: Deepgram's later words for it are not a new turn. Words that began in
       the last 0.3 s are left to come (they may be new speech it hadn't shown yet); its turn ended after more quiet. */
    const lastEnd = words.reduce((most, w) => Math.max(most, w.end ?? 0), 0);
    this.heardUntil = Math.max(this.heardUntil, lastEnd, this.streamSeconds - 0.3);
    // …and Deepgram starts afresh: words it hadn't finalized (the turn didn't wait for them) are let go of
    if (pending && this.stt?.readyState === WebSocket.OPEN) this.stt.send(JSON.stringify({ type: "Finalize" }));
    this.lastInterim = "";
    this.lastInterimWords = [];
    const itemId = this.heardItem;
    const overGanga = this.heardOverGanga;
    this.heardItem = "";
    this.heardParts = [];
    this.heardWords = [];
    this.heardOverGanga = false;
    // Only "हाँ", "हम्म", "ठीक है" while she is still talking: they are listening, not asking (unless she just asked them)
    const asked = /[?？]["”')]*$/u.test((this.reply?.spoken || this.lastSaid).trim());
    const listening = Boolean(text) && !overGanga && this.talking() && isListeningWord(text) && !asked;
    if (!text || listening || (!overGanga && this.talking() && isEcho(text, this.recentlySaid()))) {
      if (listening) logger.info("Ganga pipeline: a listening word while she talked (not a turn): she carries on");
      this.emit({ type: "conversation.item.input_audio_transcription.failed", item_id: itemId });
      return;
    }
    const sound = this.soundFrom(this.heardFrom);
    if (this.isBackground(sound, text)) {
      this.emit({ type: "conversation.item.input_audio_transcription.failed", item_id: itemId });
      return;
    }
    this.finishedAt = Date.now();
    // How long after their last word Deepgram decided they had finished (the pause it waits for)
    const lastWord = words[words.length - 1]?.end;
    if (lastWord) logger.info(`Ganga pipeline: turn ended ${Math.round((this.streamSeconds - lastWord) * 1000)} ms after their last word${why ? ` (${why})` : ""}`);
    // (her "जी, मैं सुन रही हूँ।" is finished first: floorUntil — their words are answered right after it)
    if (this.talking() && Date.now() >= this.floorUntil) this.interrupt();
    // The website's video asked their name: a look at Deepgram's words now, while Sarvam writes them down again
    // (their name at once: the website's video makes way while Sarvam writes it down properly and she answers it)
    // Her answer may be an approved one (Chatbot Manager): the embedding it is found by is made now, while Sarvam writes
    // their words down again, so it is there when she answers (no wait in the call)
    this.turnHeard = this.named && canMatchMeaning() ? text : "";
    if (this.turnHeard) void embedQuery(this.turnHeard).catch(() => undefined);
    this.feelingsHeard = haveEmotions() ? text : "";
    if (this.feelingsHeard && this.feelingsHeard !== this.turnHeard) void embedQuery(this.feelingsHeard).catch(() => undefined);
    const spokenName = this.nameAnswer(text);
    if (spokenName) this.tellName(spokenName);
    if (this.bareName(text, spokenName)) void this.isOnlyName(spokenName);
    // A sentence that fails to go in never holds up the ones after it
    this.commits = this.commits
      .then(() => this.commit(itemId, text, words, sound, spokenName))
      .catch((error) => {
        logger.warn(`Ganga pipeline: a sentence couldn't be written down: ${error?.message}`);
      });
  }

  /* What they said goes into the conversation, written down again by Sarvam: the right spelling, in their own language
     (Deepgram hears Punjabi as Telugu letters and mangles Bhojpuri and Urdu words); Deepgram's words if Sarvam can't */
  // `spokenName`: their name, as heard in Deepgram's words in answer to the website's question (the website was told it)
  private async commit(itemId: string, heard: string, words: DeepgramWord[], sound: Buffer, spokenName = "") {
    /* Their answer to the website's question for their name ("चारू", "मेरा नाम चारू है"): Sarvam writes it down in the
       call's language (Hindi, or English), not guessing the language from one word. Left to guess, it heard "चारू" as
       Gujarati "સારું"; Deepgram wrote it in Telugu letters ("సారు", "చారు") (18 Nov). The website already knows it is
       their name (tellName), so this only gets the spelling right. */
    const nameOnly = Boolean(spokenName);
    /* (Deepgram's Devanagari name was taken as it was, ~0.5 s sooner — and "अनोख अग्रवाल" went in as "आलू कग्रवाल",
       12 Dec 2026: a name is always written down by Sarvam now) */
    const devanagariName = false;
    /* English words from Deepgram in a call in Hindi ("Move it.", "Appreciate the crab." for Hindi said on the line,
       12 Dec 2026): never taken as they are — Sarvam writes them down again */
    const englishInHindi = /[a-z]/i.test(heard) && !/[ऀ-ॿ]/.test(heard) && this.heardLanguage !== "en";
    // Deepgram sure enough of its words (the phone): taken as they are, without waiting for Sarvam. Never a number
    // (a mobile number, a date): one digit heard wrong matters, so Sarvam writes it down as before
    /* Called by name for one of her fixed lines (3-way call), or only checking she is there ("गंगा, सुन रही हो?"):
       Deepgram's words are enough, and her answer doesn't wait for Sarvam (0.2–0.6 s, up to its time limit) */
    const checkOnly = !nameOnly && !saysNumber(heard) && (this.options.onlyWhenNamed ? this.options.onlyWhenNamed.test(heard) && calledFor(heard) !== "" : isCheckingIn(heard));
    const trusted =
      devanagariName ||
      checkOnly ||
      (!nameOnly && !englishInHindi && !saysNumber(heard) && Boolean(this.options.trustDeepgram && words.length && sureOf(words) >= this.options.trustDeepgram));
    /* The website's call: whose voice it is, checked while Sarvam writes it down (chat.speakers) — another voice in the
       room is left out (30 Nov 2026) */
    const voiceCheck = this.options.website && this.options.diarize ? this.voices.check(sound) : null;
    let better =
      !trusted && sound.length > MIN_SOUND_BYTES
        ? await transcribeWithSarvam({ buffer: wavOf(sound), mimetype: "audio/wav" }, this.options.sarvamTimeoutMs || SARVAM_STT_TIMEOUT_MS, nameOnly ? (this.heardLanguage === "en" ? "en-IN" : "hi-IN") : undefined)
        : null;
    // (only when Sarvam answered: paused for no credits, or past its time limit, it charged nothing)
    if (better) recordUsage(this.sessionId, { sttSeconds: sound.length / 32000, sttProvider: "sarvam" });
    const voice = voiceCheck ? await voiceCheck : null;
    if (this.voices.sentSeconds) recordUsage(this.sessionId, { sttSeconds: this.voices.sentSeconds, sttProvider: "deepgram" });
    // How loud and how clear their voice came on the phone: faint or unclear, her answer asks them to speak up (FAINT_NOTE)
    if (!this.options.website && !this.options.onlyWhenNamed && sound.length > MIN_SOUND_BYTES) {
      const level = speechLevel(sound);
      const sure = words.length ? sureOf(words) : 1;
      this.voiceQuality = level < FAINT_LEVEL ? "faint" : words.length && sure < UNCLEAR_SURE ? "unclear" : "";
      logger.info(`Ganga pipeline: their voice ${level ? Math.round(20 * Math.log10(level)) : -90} dBFS, Deepgram sure ${sure.toFixed(2)}${this.voiceQuality ? ` — ${this.voiceQuality}` : ""}`);
    }
    if (this.closed) return;
    if (voice?.keep === "none") {
      logger.info(`Ganga pipeline: another voice only, not the visitor's ("${voice.left.slice(0, 60)}"): not answered`);
      traceStep(this.sessionId, "voice", "diarize", `another voice left out: “${voice.left.slice(0, 50)}”`);
      this.emit({ type: "conversation.item.input_audio_transcription.failed", item_id: itemId });
      this.emit({ type: "pipeline.other_voice", item_id: itemId, text: voice.left, alone: true });
      return;
    }
    if (voice?.keep === "main") {
      logger.info(`Ganga pipeline: two voices in one turn — the visitor's kept, another left out ("${voice.left.slice(0, 60)}")`);
      traceStep(this.sessionId, "voice", "diarize", `kept the visitor's words, left out “${voice.left.slice(0, 40)}”`);
      // (Sarvam heard both voices: Deepgram's words in theirs are taken)
      heard = voice.text;
      words = voice.words as DeepgramWord[];
      better = null;
      this.emit({ type: "pipeline.other_voice", item_id: itemId, text: voice.left, alone: false });
    }
    // (admin → Demo Bot: who heard it)
    traceStep(this.sessionId, this.options.website ? "voice" : "phone", "deepgram", heard);
    if (better?.text) traceStep(this.sessionId, this.options.website ? "voice" : "phone", "sarvam", better.text);
    logger.info(
      `Ganga pipeline: written down ${Date.now() - this.finishedAt} ms after the visitor finished (${better?.text ? (nameOnly ? "Sarvam, their name" : "Sarvam") : devanagariName ? "Deepgram, their name" : trusted ? "Deepgram, sure" : "Deepgram"})`
    );
    /* Deepgram's words (Sarvam couldn't) are in Devanagari, not in Telugu, Kannada or Urdu letters: Deepgram writes Hindi
       in them now and then, and given "ಮೋಕ್ಷ ವಾಯೇಜ್…" she answered in Kannada (19 Nov 2026, Sarvam out of credits). Left as
       written only in a conversation already in that language (as Sarvam heard it). Their name too, always. */
    const ownLetters = LANGUAGES[this.heardLanguage] && !LANGUAGES[this.heardLanguage].includes("Devanagari");
    const inDevanagari = !better?.text && (nameOnly || !ownLetters) ? toDevanagariLetters(heard) : heard;
    if (inDevanagari !== heard) logger.info("Ganga pipeline: Deepgram wrote their words in another script: read in Devanagari");
    let text = brandHeard(better?.text || inDevanagari);
    let language = better?.text ? String(better.language || "").slice(0, 2) : this.heardLanguage;
    /* A word or two can't tell a new language: Sarvam heard a name ("चारू") as Gujarati "સારું" (fine, okay), so it wasn't
       taken as her name and she went on in Gujarati (18 Nov). Unless the conversation is already in that language,
       Deepgram's words (Hindi or English) are taken instead. */
    if (
      better?.text &&
      language &&
      !["hi", "en"].includes(language) &&
      language !== this.heardLanguage &&
      wordsOf(text).length < FEWEST_WORDS_FOR_A_LANGUAGE &&
      heard.trim()
    ) {
      logger.info(`Ganga pipeline: "${language}" heard in a word or two: taken as Deepgram heard it, in the conversation's language`);
      text = brandHeard(ownLetters ? heard : toDevanagariLetters(heard));
      language = this.heardLanguage || "hi";
    }
    // Punjabi only with Punjabi words in it — two to switch a Hindi call to Punjabi, one to stay in it; otherwise it was
    // Hindi (written in Gurmukhi by Sarvam): read in Devanagari, and the call goes back to Hindi
    if (language === "pa" && punjabiWords(text) < (this.heardLanguage === "pa" ? 1 : PUNJABI_TO_SWITCH)) {
      if (/[\u0A00-\u0A7F]/.test(text)) text = toDevanagari(text);
      language = "hi";
    }
    // Deepgram's words (no Sarvam) in a call taken for Punjabi: with no Punjabi word in them they are Hindi again
    if (!better?.text && language === "pa" && !punjabiWords(text)) language = "hi";
    /* Asked for Hindi (in this turn, or this turn with their last one: a request said in two halves): Hindi from now on.
       A regional language other than Punjabi (which has its own words to go by) only when heard twice running or asked
       for; otherwise the words are read in Devanagari and the reply stays in Hindi (11 Dec 2026) */
    const previousTurn = String([...this.history].reverse().find((m) => m.role === "user")?.content ?? "");
    const askedNow = askedLanguage(text) || askedLanguage(`${previousTurn} ${text}`) || (HINDI_ASKED.test(text) || HINDI_ASKED.test(`${previousTurn} ${text}`) ? "Hindi" : "");
    if (askedNow === "Hindi" || askedNow === "Hinglish") this.hindiAsked = true;
    else if (askedNow && askedNow !== "English") this.hindiAsked = false;
    if (language && !["hi", "en"].includes(language)) {
      this.regionalTimes = this.regionalHeard === language ? this.regionalTimes + 1 : 1;
      this.regionalHeard = language;
      const askedThis = Boolean(askedNow) && askedNow === LANGUAGE_NAME[language];
      const tooSoon = language !== "pa" && language !== this.heardLanguage && this.regionalTimes < REGIONAL_TO_SWITCH;
      if (!askedThis && (this.hindiAsked || tooSoon)) {
        logger.info(`Ganga pipeline: "${language}" heard ${this.hindiAsked ? "after they asked for Hindi" : "once"}: taken as Hindi`);
        if (/[\u0980-\u0D7F]/.test(text)) text = brandHeard(toDevanagariLetters(text));
        language = "hi";
      }
    } else {
      this.regionalHeard = "";
      this.regionalTimes = 0;
    }
    this.heardLanguage = language;
    // A number read out (a mobile number, an OTP) in Gujarati or Hindi words or digits: in 0–9, for her and the team
    text = withDigits(text);
    // The phone network's announcement (the caller put her on hold), or a piece of it soon after: not the caller — no reply
    if (!this.options.website && (CARRIER_HOLD.test(text) || (Date.now() < this.carrierQuietUntil && CARRIER_PIECE.test(text) && wordsOf(text).length <= 10))) {
      this.carrierQuietUntil = Date.now() + CARRIER_QUIET_MS;
      logger.info(`Ganga pipeline: the phone network's announcement ("${text.slice(0, 60)}"): not the caller, no reply`);
      return;
    }
    this.carrierQuietUntil = 0;
    // How sure Deepgram was of each word (when its words are used): the website leaves out a cough, a click or a TV
    // (not for their name: a name is often heard less surely, and the website would take it for a noise and drop it)
    const logprobs = better?.text || nameOnly ? undefined : words.map((w) => ({ logprob: Math.log(Math.max(w.confidence ?? 1, 1e-4)) }));
    this.emit({ type: "conversation.item.input_audio_transcription.completed", item_id: itemId, transcript: text, logprobs, language: better?.text ? language : undefined });
    /* (the website only, and once a call: on the phone Deepgram takes one caller on a noisy line for two or three people —
       12 Dec 2026: "क्या कोई एक व्यक्ति पहले पूरी बात बता सकते हैं?" five times to one man calling from a hospital) */
    const several = this.options.diarize && this.options.website && !this.severalAsked && severalSpeakers(words);
    if (several) this.severalAsked = true;
    /* Their name for her answer: Sarvam's spelling when what it wrote is their name too, else the name as heard. Her
       answer re-read Sarvam's words alone, and when they didn't read as a name ("माय नेम इज चारु", "ये दो रहे हैं") she
       asked for it again although the website had already taken it as their name (18 Nov). */
    this.heardName = nameOnly ? this.nameAnswer(text) || spokenName : "";
    if (this.bareName(text, this.heardName)) void this.isOnlyName(this.heardName);
    this.addTurn(itemId, text);
    const english = /[a-z]/i.test(text) && !/[\u0900-\u097F]/.test(text);
    if (this.options.onlyWhenNamed) {
      const named = this.options.onlyWhenNamed.test(text);
      /* Waiting on hold for the senior (the music playing): "कॉल मत मिलाओ" stops the transfer at once; a request for her
         ("एम्बुलेंस भेज दो", "आप ही बता दो") is checked with them first — with or without her name. Anything else they say
         meanwhile (to someone near them) isn't for her. (26 Nov 2026) */
      const wish = this.waitingForSenior ? waitingRequest(text) : "";
      if (wish && Date.now() > this.followUpUntil) {
        logger.info(`Ganga pipeline: on hold for the senior, the caller said "${text.slice(0, 60)}" (${wish})`);
        this.followUpUntil = Date.now() + FOLLOW_UP_MS;
        void this.respond(undefined, wish === "stop" ? WAIT_STOP_NOTE(text) : wish === "callback" ? WAIT_CALLBACK_NOTE(text) : WAIT_ASK_NOTE(text));
        return;
      }
      // A conference with the team: she listens, and answers only when someone says her name — or just after her line to
      // it ("गंगा?" … "जी, मैं सुन रही हूँ।" … "कल सुबह 10 बजे का पिकअप नोट कर लो"): those words are hers too, once
      /* …but not words said to someone else by name, even just after her line: "रिशव भाई, बोल रहे हो?" to the senior
         was answered "जी, बताइए, सुन रही हूँ" (28 Nov 2026) */
      if (!named && Date.now() <= this.followUpUntil && toSomeoneElse(text)) {
        logger.info(`Ganga pipeline: 3-way call, said to someone else by name (she stays quiet): "${text.slice(0, 60)}"`);
        return;
      }
      if (!named && Date.now() > this.followUpUntil) {
        // (in the logs: when she stays quiet although they called her, whether her name was heard as something else)
        logger.info(`Ganga pipeline: 3-way call, heard without her name (she stays quiet): "${text.slice(0, 60)}"`);
        return;
      }
      this.followUpUntil = 0;
      // Their answer to her offer of a call back on hold (everyone was busy): a yes notes it, a no keeps them waiting
      if (Date.now() <= this.callbackOfferUntil) {
        this.callbackOfferUntil = 0;
        logger.info(`Ganga pipeline: on hold, their answer to her offer of a call back: "${text.slice(0, 60)}"`);
        void this.respond(undefined, CALLBACK_ANSWER_NOTE(text));
        return;
      }
      if (!named) logger.info("Ganga pipeline: 3-way call, the words after her line to her name: she answers them");
      /* Only her name ("गंगा?"), "सुन रही हो?" / "कॉल पर हो?" with it, or "नोट कर लो": her fixed line at once (made
         ahead, no model), and what they say next is hers (23 Nov 2026: called by name in a 3-way call, she said nothing) */
      const line = named ? calledFor(text) : "";
      if (line) {
        logger.info(`Ganga pipeline: called by name in the 3-way call (${line}): her line at once`);
        this.followUpUntil = Date.now() + FOLLOW_UP_MS;
        void this.respond(WHEN_CALLED[english ? "en" : "hi"][line]);
        return;
      }
    }
    // Sexual or obscene words: no answer from the model, her closing line (see closeForObscene)
    if (!this.options.onlyWhenNamed && isObscene(text)) {
      void this.closeForObscene(text);
      return;
    }
    // The intro video is still talking: only their name is answered now (see introPlaying)
    if (this.introPlaying && !this.heardName) {
      this.answerAfterIntro = true;
      logger.info("Ganga pipeline: heard while the intro video talks: answered once it has asked their name");
      return;
    }
    /* Her "आपका नाम … ही है न?": a yes — her question at once; a no — she asks them to say it again (and takes the new one) */
    if (this.nameConfirmFor) {
      const heardAs = this.nameConfirmFor;
      this.nameConfirmFor = "";
      const yes = /^(?:जी|हाँ|हां|हा|हान|सही|बिल्कुल|ठीक|yes|haan|han|ha|ji|right|correct|ok|okay|ओके)/iu.test(text.trim()) && !/नहीं|नही|गलत|ग़लत|\bno\b|\bnahi\b|wrong/iu.test(text);
      const no = /^(?:नहीं|नही|ना|no|nahi|nahin|गलत|ग़लत|wrong)/iu.test(text.trim()) && !/नाम\s+\S+\s+है|naam\s+\S+\s+hai|name\s+is/iu.test(text);
      if (yes && wordsOf(text).length <= 5) {
        const ask = this.afterNameConfirm;
        this.afterNameConfirm = null;
        void this.respond(english ? `Thank you, ${heardAs} ji. ${ask ? ask.en : "Please tell me, how can I help you?"}` : `धन्यवाद, ${heardAs} जी। ${ask ? ask.hi : "बताइए, किस तरह मदद कर सकती हूँ?"}`);
        return;
      }
      if (no) {
        logger.info(`Ganga pipeline: the name was heard wrong ("${heardAs}"): she asks them to say it again`);
        this.named = false;
        this.nameForms = [];
        this.nameAsked = true;
        void this.respond(english ? "Oh, I'm sorry — could you please tell me your name once more?" : "माफ़ कीजिए, मुझसे सुनने में गलती हुई — कृपया अपना नाम एक बार फिर बताइए।");
        return;
      }
    }
    /* A phone call with the team on hand: they ask for a person ("सीनियर से बात कराओ", "जल्दी करवाओ"), or say yes to her
       offer of one ("जोड़ दूँ?" — "हाँ जी"): her handover line at once and the call handed over */
    // ("क्यों नहीं कराई?" is no refusal: they want it)
    const refused = NO_TO_TEAM.test(text) && !/क्यों\s*(?:नहीं|नही)|\bkyu+n?\s*(?:nahi|nhi)\b|why\s+(?:not|didn'?t)/iu.test(text);
    // (a no to her offer of the senior: not offered again on its own — only when they ask for one)
    // (her offer in a long call, LONG_CALL_TEAM: their no to it is only a no for now)
    if (refused && TEAM_OFFERED.test(this.lastSaid) && !this.teamOfferAsked) this.teamDeclined = true;
    if (this.teamOnHand() && !refused && (ASKS_FOR_TEAM.test(text) || (TEAM_OFFERED.test(this.lastSaid) && YES_TO_TEAM.test(text.trim()) && wordsOf(text).length <= 6))) {
      logger.info(`Ganga pipeline: they want the team ("${text.slice(0, 50)}"): her handover line and the transfer`);
      this.transferAfterLine = true;
      this.transferTopicNext = this.history
        .filter((m) => m.role === "user")
        .slice(-4)
        .map((m) => String(m.content ?? ""))
        .join(" ")
        .slice(-160);
      void this.respond(this.options.handoverLine || "जी, मैं अभी आपकी कॉल हमारे वरिष्ठ अधिकारी से जोड़ रही हूँ। कृपया लाइन पर बने रहिए।");
      return;
    }
    /* A phone call: her "anything else?" answered with only a no or thanks ("Ok. Thank you", "नहीं, बस"): the team's
       ending (AI Training → Ending) and the call ends — not left to the model (11 Dec 2026: after the senior left the
       3-way call, "Ok. Thank you" got nothing and the call stayed open) */
    const done = !this.options.website && ASKED_ANYTHING_MORE.test(this.lastSaid) ? goodbyeIn(text, this.lastSaid) : null;
    if (done) {
      void this.sayGoodbye(done === "en");
      return;
    }
    // (an OTP said while one is awaited for "call me now": the model is told it is the code — see otpHeardNote)
    void this.otpHeardNote(text).then((otp) =>
      this.respond(undefined, [several && !this.options.onlyWhenNamed ? SEVERAL_SPEAKERS : "", otp].filter(Boolean).join("\n") || undefined)
    );
  }

  /** A death or a body to move in the call's last few lines (theirs, or hers about it), not one long ago */
  private bodyInCall() {
    const recent = this.history.slice(-8);
    const theirs = recent.filter((m) => m.role === "user").map((m) => String(m.content ?? "")).join(" ");
    const all = recent.map((m) => String(m.content ?? "")).join(" ");
    // (her words about the पार्थिव शरीर in pre-booking answers are no body to move now)
    return !PAST_DEATH.test(theirs) && (BODY_CONTEXT.test(PRE_BOOKING_TALK.test(all) ? theirs : all) || URGENT_WORDS.test(theirs));
  }

  /** A phone call whose transfer to the team can go ahead now (not the website, not a 3-way call, not on hold for one) */
  private teamOnHand() {
    return (
      !this.options.website &&
      !this.options.onlyWhenNamed &&
      !this.waitingForSenior &&
      Boolean(this.options.handoverSaid) &&
      Boolean(this.options.tools?.some((t) => t.type === "function" && t.function.name === "transfer_to_team"))
    );
  }

  /** The AI can't answer (chat.health): a phone call handed to the team when it can be, else the helpline (a phone call
      then ends; the website's chat stays open) */
  private whenAiDown(english: boolean) {
    const lang = english ? "en" : "hi";
    const canTransfer =
      !this.options.website && Boolean(this.options.handoverSaid) && Boolean(this.options.tools?.some((t) => t.type === "function" && t.function.name === "transfer_to_team"));
    logger.info(`Ganga pipeline: the AI can't answer — ${canTransfer ? "the call is handed to the team" : "the helpline is given"}`);
    if (canTransfer) this.transferAfterLine = true;
    else if (!this.options.website) this.endAfterLine = true;
    void this.respond(canTransfer ? AI_DOWN.transfer[lang] : AI_DOWN.helpline[lang]);
  }

  /** The team's ending (AI Training → Ending) with their name, and the phone call ends once it has been said */
  private async sayGoodbye(english: boolean) {
    const name = english ? this.nameForms[0] : this.nameForms.find((form) => /[ऀ-ॿ]/u.test(form)) || this.nameForms[0];
    const { ending } = await getTrainingSettings().catch(() => ({ ending: null as null | { en: string; hi: string } }));
    const line = ending ? endingFor(english ? ending.en : ending.hi, name).trim() : english ? "Thank you. Take care. Namo Gange Namaskar." : "धन्यवाद जी। अपना ख्याल रखिएगा। नमो गंगे नमस्कार।";
    logger.info("Ganga pipeline: their goodbye to her \"anything else?\": the team's ending, and the call ends");
    this.endAfterLine = true;
    void this.respond(line);
  }

  /* Six digits heard while this chat waits for the WhatsApp OTP of "call me now": a note that they are the code, so the
     model calls call_me_now with it (30 Nov 2026: "234348" was answered three times with her line for refusing it) */
  private async otpHeardNote(text: string): Promise<string> {
    if (!this.options.abuseIp) return "";
    const code = withDigits(text).replace(/\D/g, "");
    if (!/^\d{6}$/.test(code)) return "";
    const chat = await Chat.findOne({ sessionId: this.sessionId }).select({ "callNow.status": 1 }).lean<any>().catch(() => null);
    if (chat?.callNow?.status !== "otp") return "";
    logger.info(`Ganga pipeline: the OTP for "call me now" heard (${this.sessionId}): the model is told to check it`);
    return `THEY JUST SAID THE WHATSAPP OTP: ${code}. Call call_me_now with code "${code}" now, before saying anything else. Never tell them they refused it.`;
  }

  /* Their words go into the conversation. If nothing came from her since their last words (her answer hadn't started,
     or was only her short "अच्छा, बताती हूँ।"), they paused and went on: one turn, so she answers the whole of it. In the
     calls tested she answered each half on its own ("…वंश चौधरी ने।" then "उन्होंने कहा पर सर।", "क्या मतलब है?"). */
  private addTurn(itemId: string, text: string) {
    const last = this.history[this.history.length - 1];
    const shortLine = last?.role === "assistant" && !last.tool_calls?.length && typeof last.content === "string" && SHORT_LINES.has(last.content.trim());
    const previous = shortLine ? this.history[this.history.length - 2] : last;
    const turn = this.lastTurn;
    // Not in a conference with the team: there she only answers when named, so their words follow one another anyway
    if (turn && previous === turn.message && typeof turn.message.content === "string" && Date.now() - turn.at < JOIN_WITHIN_MS && !this.options.onlyWhenNamed) {
      if (shortLine) this.history.pop();
      const at = turn.message.content.length;
      turn.message.content = `${turn.message.content} ${text}`;
      turn.at = Date.now();
      this.joined.set(itemId, { message: turn.message, at, part: text });
      // (the question is now both parts: Deepgram's words for the last part alone don't stand for it)
      this.turnHeard = "";
      logger.info("Ganga pipeline: their words joined to what they said just before (no answer in between)");
      return;
    }
    const message: ChatCompletionUserMessageParam = { role: "user", content: text };
    this.history.push(message);
    this.userItems.set(itemId, message);
    this.lastTurn = { message, at: Date.now() };
  }

  /* ── Answering: OpenAI thinks, Sarvam speaks ── */

  private interrupt() {
    this.cancelReply();
    this.playing = false;
    this.emit({ type: "pipeline.interrupt" });
  }

  private cancelReply() {
    const reply = this.reply;
    if (!reply) return;
    this.reply = null;
    reply.abort.abort();
    // What she had already said stays in the conversation, so she knows where she was cut off
    if (reply.spoken) {
      this.history.push({ role: "assistant", content: reply.spoken });
      this.lastSaid = reply.spoken;
    }
    this.emit({ type: "response.done", response: { id: reply.id, status: "cancelled", output: [] } });
  }

  /** A reply from OpenAI, or a fixed line (the greeting), read out sentence by sentence */
  // `extra`: a one-off instruction for this reply (coming back from hold)
  private async respond(fixed?: string, extra?: string) {
    this.cancelReply();
    const client = getOpenAI();
    if (this.closed || this.onHold || (!client && !fixed)) return;
    /* They asked to hear what she has just written on their screen ("bolkar batao"): she reads that out as it is, and
       nothing new appears in the chat (5 Dec 2026: the model wrote the same answer again, then she said it) */
    const heardNow = String([...this.history].reverse().find((m) => m.role === "user")?.content ?? "");
    const yesToHear = this.offeredAloud && YES_TO_HEAR.test(heardNow.trim());
    const readOut = !fixed && !extra && Boolean(this.lastShown) && (SPEAK_ALOUD.test(heardNow) || yesToHear);
    if (readOut) {
      fixed = this.lastShown;
      logger.info(`Ganga pipeline: asked to hear it${yesToHear ? " (yes to her offer)" : ""}: she reads out what is on their screen`);
    }
    if (readOut || !fixed) {
      this.lastShown = "";
      this.offeredAloud = false;
    }
    const reply: Reply = { id: `resp_${randomUUID()}`, itemId: `item_${randomUUID()}`, abort: new AbortController(), spoken: "", startedAt: Date.now() };
    this.reply = reply;
    const live = () => this.reply === reply && !this.closed;
    // (read out: no new message in the chat, the words are on the screen already)
    if (!readOut) this.emit({ type: "conversation.item.added", item: { id: reply.itemId, type: "message", role: "assistant", content: [{ type: "output_audio" }] } });

    /* The whole reply is said in two takes at most: her first sentence, then the rest (see flush). Made sentence by
       sentence, Sarvam changed pace, pitch and tone from one sentence to the next; ElevenLabs, given the sentence before,
       keeps them. Her short line ("अच्छा, बताती हूँ।", made once ahead of time) fills the wait while the model writes,
       and the sound goes out piece by piece while it is still being made. Each part (her short line, the reply) goes out in
       order, numbered, and the browser shows its text only once its sound starts playing, so the chat never runs ahead
       of her voice and the reply appears whole. */
    let queue = Promise.resolve();
    let shownQueue = Promise.resolve();
    const shown: string[] = [];
    const kept: string[] = []; // what she actually says (the name taken out where it was too soon), for the conversation
    const name = this.nameFilter(this.repliesSinceName >= NAME_GAP);
    let first = true;
    let parts = 0;

    // A short line of her own ("जी।", "एक मिनट…"), in Hindi or English, never right after a tool's result
    const lastWords = String([...this.history].reverse().find((m) => m.role === "user")?.content ?? "");
    // About Namo Gange Trust or its subjects (asthi visarjan, Ganga, a mela…): hers to answer (see aboutOurSubjects)
    // (what Namo Gange Trust does, however its name came out: ours too — WHAT_WE_DO)
    const asksWhatWeDo = WHAT_WE_DO.test(lastWords);
    const ours = aboutOurSubjects(lastWords) || (asksWhatWeDo ? "Namo Gange Trust" : "");
    const hindi = /[\u0900-\u0963\u0966-\u097F]/.test(lastWords); // Devanagari letters, not the "।" Punjabi uses too
    const punjabi = /[਀-੿]/.test(lastWords);
    // (letters, not only digits: "9 2 2 0 1 2 4 6 9 0" was read back in English — 12 Dec 2026)
    const english = !hindi && /[a-z]/i.test(lastWords) && /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u.test(lastWords);
    const afterTool = this.history[this.history.length - 1]?.role === "tool";
    const recentWords = this.history
      .filter((m) => m.role === "user")
      .slice(-3)
      .map((m) => String(m.content ?? ""))
      .join(" ");
    const sadMoment = SAD.test(recentWords) || WORRY.test(recentWords);
    let fillerSaid = false;
    let ownWords = false; // the model's own words have started
    let lookedUp = false;
    let shownOnScreen = ""; // a long answer written in the chat instead of said (ON_SCREEN)
    /* The website's call: a first sentence that is long, or a list giving each thing's details ("तीन पैकेज हैं: सम्मान
       सेवा, जिसमें…; श्रद्धा सेवा, जिसमें…"), isn't said at once: a long answer then begins with what it names */
    const holdFirst = (sentence: string) => {
      if (fixed || !this.options.website || sayItAloud) return false;
      const words = sentence.trim().split(/\s+/).length;
      const ended = /[।!?….]["”')]*$/.test(sentence.trim());
      return !ended || words > OVERVIEW_WORDS || (/[:;]/.test(sentence) && words > 15);
    };
    // They asked to hear it ("bolkar batao"): this answer only is said in full; the next long one is written again
    const sayItAloud = !fixed && SPEAK_ALOUD.test(lastWords);
    // English ones only after a whole English sentence: a lone "hello" or "ok" is said in Hindi calls too, and gets Hindi
    /* …but not a few English words inside a call that has been in Hindi ("I love you", "thank you so much"): she goes on in
       Hindi (25 Nov 2026: that was answered in English). A longer English message, or a call in English, gets English. */
    const earlierTurns = this.history.filter((m) => m.role === "user").slice(-5, -1);
    /* (their first words after her Hindi greeting count as Hindi too: 11 Dec 2026, a name misheard as "No vueltis
       ordenancia" got "Sorry, I didn't understand that…" in English) */
    const earlierInHindi =
      earlierTurns.some((m) => /[ऀ-ॣ०-ॿ]/.test(String(m.content ?? ""))) ||
      (!earlierTurns.length && this.history.some((m) => m.role === "assistant" && /[ऀ-ॿ]/.test(String(m.content ?? ""))));
    const englishWords = lastWords.trim().split(/\s+/).length;
    /* The language they asked for ("Can you speak in English rather?" — six English words, which the rule above took for
       "a few", so she was told to stay in Hindi: 27 Nov 2026), now or earlier: kept until they ask for another */
    const askedBefore =
      [...this.history]
        .reverse()
        .filter((m) => m.role === "user")
        .map((m) => askedLanguage(String(m.content ?? "")))
        .find(Boolean) || "";
    /* …but what they speak now comes first: asked for Hindi earlier, then speaking Punjabi, they are answered in Punjabi
       (2 Dec 2026: a Hindi call went on in Hindi after the visitor spoke Punjabi). Asked in this very turn ("पंजाबी में
       बात करो"), this reply is already in it. */
    // (Haryanvi, Bhojpuri, Marathi… Sarvam may write down as Hindi: known by their own words)
    const dialectNow = LANGUAGES[this.heardLanguage] ? "" : spokenLanguage(lastWords);
    const speakingNow = LANGUAGE_NAME[this.heardLanguage] || dialectNow;
    // (asked for Hindi, even in two halves: Hindi, until they ask for another language)
    const askedFor = askedLanguage(lastWords) || (this.hindiAsked && !speakingNow ? "Hindi" : "") || (speakingNow && speakingNow !== askedBefore ? "" : askedBefore);
    const askedEnglish = askedFor === "English";
    const askedHindi = askedFor === "Hindi" || askedFor === "Hinglish";
    const askedOther = askedFor && !askedEnglish && !askedHindi ? askedFor : "";
    const englishSentence = askedEnglish || (!askedFor && !dialectNow && english && englishWords >= 3 && !(earlierInHindi && englishWords <= 6));
    const fillers = askedOther ? undefined : punjabi ? FILLERS.pa : englishSentence ? FILLERS.en : hindi || english ? FILLERS.hi : undefined;
    /* Her last line asked for their number: what they read out since then is judged as one number, whatever the pieces it
       came in ("63", "9649", "74": 25 Nov 2026 she read back 634-950-000, made up, and then the 8 digits 63964974 as their
       number). Only a whole 10-digit number is said back; fewer is "not complete yet", never read back or guessed. */
    const numberAsked = !fixed && !afterTool && asksForNumber(this.lastSaid);
    // Her last line was about the OTP: the digits they say are the OTP, never judged as a mobile number (2 Dec 2026)
    const otpAsked = !numberAsked && ASKS_OTP.test(this.lastSaid);
    const so = numberAsked ? numberSoFar(numberPieces(this.history)) : null;
    // A number they have just said is said back to them before it is saved (unless she already did and they repeat it)
    const mobile = !fixed && !afterTool ? mobileIn(lastWords) || (so?.complete ? so.digits : "") : "";
    const readBack = mobile && !this.lastSaid.replace(/\D/g, "").includes(mobile) ? mobile : "";
    // Digits said as their number that can't be one (1234567890, 9999999999, 13 digits): said so, never read back
    const badNumber =
      !fixed && !afterTool && !mobile && !otpAsked && (numberAsked || withDigits(lastWords).replace(/[\d\s+\-।.]/g, "").length <= 3)
        ? (so?.problem ?? numberProblem(lastWords))
        : null;
    // They are reading their number out and it isn't whole yet (fewer than 10 digits, or number words only)
    const partialNumber = !mobile && !badNumber && so?.partial ? so : null;
    // They put right a name she misheard ("बिजली" for "अंजलि"): she says sorry and uses the one they gave from now on
    const again = !fixed && !extra && this.named && !afterTool ? nameAgain(lastWords) : "";
    const corrected = again && !this.nameForms.some((form) => form.toLowerCase() === again.split(" ")[0].toLowerCase()) ? again : "";
    // Not in the replies just after one (a short line every time sounds scripted), however late they are
    if (!fixed && !afterTool) this.repliesSinceShortLine++;
    const fillerAllowed = this.repliesSinceShortLine > REPLIES_WITHOUT_SHORT_LINE;
    /* "Hello?" in the middle of the call (she had gone quiet): she says she is there and carries on. In a call tested she
       answered it as a new conversation ("अच्छा जी। Namaskar. Batayein, aap kis baare mein jaanna chahenge?") */
    // (her name alone once their name is known — asked for it, "गंगा" may be theirs; "सुन रही हो?" / "आवाज़ आ रही है?" /
    // "hello?" at any time: 10 Dec 2026, the team — before their name, it went to the model: late, and "ठीक है, बताती हूँ।" first)
    const checkingIn =
      !fixed && !extra && !afterTool && isCheckingIn(lastWords) && this.history.filter((m) => m.role === "user").length > 1 && (this.named || ASKS_IF_HEARD.test(lastWords));
    /* Only "no" ("नो", "नहीं") when her last line didn't ask whether they need anything else (it may have been cut off
       mid-answer): not a goodbye. She can't end the call in this reply (end_conversation isn't offered) and is told so. */
    const notGoodbye = !fixed && !extra && !afterTool && isBareNo(lastWords) && !askedAnythingElse(this.lastSaid);
    if (notGoodbye) logger.info("Ganga pipeline: only \"no\", and she hadn't asked whether they need anything else: not a goodbye");
    /* The call now (website): offered once, and their yes to her offer goes straight to call_me_now (27 Nov 2026:
       "हाँ मेरी बात कराओ अभी" — asking again to talk to someone — got the whole offer said again) */
    const callNowOn = Boolean(this.options.website && this.options.callNow) && !this.callNowOff;
    const herLast = [...this.history].reverse().find((m) => m.role === "assistant");
    const offeredJustNow = callNowOn && !fixed && !extra && !afterTool && offersCallNow(herLast?.content);
    // (her offer gave the call back as the other choice: "अभी" chooses the call now, "कॉल-बैक" / "बाद में" the call back)
    const bothOffered = offeredJustNow && CALL_BACK_WORDS.test(String(herLast?.content || ""));
    const wantsCallBack = wantsCallBackIn(lastWords);
    const yesToCallNow =
      offeredJustNow &&
      !CALL_NO.test(lastWords) &&
      !wantsCallBack &&
      (bothOffered ? CHOSE_NOW.test(lastWords) : CALL_YES.test(lastWords.trim()));
    const onlyYes = bothOffered && !yesToCallNow && !wantsCallBack && !CALL_NO.test(lastWords) && CALL_YES.test(lastWords.trim());
    if (offeredJustNow && CALL_NO.test(lastWords) && !wantsCallBack) this.callNowDeclined = true;
    // Their call back: to her offer, or asked for themselves before she offered it
    const choseCallBackNow = callNowOn && !this.choseCallBack && !fixed && !extra && !afterTool && wantsCallBack && (offeredJustNow || CALL_BACK_WORDS.test(lastWords));
    if (choseCallBackNow) this.choseCallBack = true;
    if (yesToCallNow) this.choseCallNow = true;
    if (choseCallBackNow || this.callNowDeclined || this.callNowOff) this.choseCallNow = false;
    // (chosen on an earlier turn, and call_me_now not called yet: their topic or number now)
    const callNowChosen = callNowOn && this.choseCallNow && !yesToCallNow && !fixed && !extra && !afterTool && !callNowUnderWay(this.history);
    const offeredBefore = callNowOn && this.history.some((m) => m.role === "assistant" && offersCallNow(m.content));
    /* They asked for the details on WhatsApp and have just said yes to her reading back their number: the details are
       sent now (send_package_details), never the call now or a call back offered instead — and not right after they
       are sent either (7 Dec 2026: "ये सारी डिटेल्स व्हाट्सएप पे भेज दो" → number → "सही है" → "क्या मैं अभी फ़ोन पर
       आपकी बात उनसे करवा दूँ, या आपका कॉल-बैक दर्ज कर दूँ…") */
    const readBackNumber = !fixed && !extra && !afterTool ? (this.lastSaid.match(READ_BACK_NUMBER)?.[1] ?? "") : "";
    const askedWhatsApp = this.history
      .filter((m) => m.role === "user")
      .slice(-6)
      .some((m) => WHATSAPP_ASK.test(String(m.content ?? "")));
    /* Their answer to the number read back: a yes anywhere in it ("आपका नंबर ये सही है", 7 Dec 2026 — not only at its
       start), no "नहीं" / "गलत", and no other number; words that are neither (a misheard "रात के लिए उठना हो जाता") get
       the number asked about once more, never the call now offered instead (it was, 7 Dec 2026) */
    const whatsAppNumber = Boolean(readBackNumber) && askedWhatsApp;
    const otherNumber = mobileIn(lastWords);
    const numberNo = CALL_NO.test(lastWords) || NUMBER_WRONG.test(lastWords) || Boolean(otherNumber && otherNumber !== readBackNumber);
    const sendOnWhatsApp = whatsAppNumber && !numberNo && (CALL_YES.test(lastWords.trim()) || NUMBER_RIGHT.test(lastWords));
    const numberUnclear = whatsAppNumber && !numberNo && !sendOnWhatsApp && !otherNumber;
    /* Asked for it on WhatsApp again ("मैंने आपसे व्हाट्सएप पर डिटेल्स भेजने के लिए बोला था", "ऑलरेडी आपको मोबाइल नंबर बता
       चुके हैं", 7 Dec 2026) with their number given in this call already: never asked for again — sent at once when
       they said yes to it before, else said back to them ("आपका नंबर … है, सही है?") */
    const known =
      !fixed && !extra && !afterTool && !readBackNumber && !mobile && askedWhatsApp && (WHATSAPP_ASK.test(lastWords) || ALREADY_GAVE.test(lastWords))
        ? numberInCall(this.history)
        : { phone: "", confirmed: false };
    const sendKnown = Boolean(known.phone) && known.confirmed && !CALL_NO.test(lastWords.replace(/भेज(?:ी|ा)?\s*नहीं|नहीं\s*भेज\S*|nahi\s*bhej\w*/giu, ""));
    const askKnown = Boolean(known.phone) && !sendKnown;
    if (known.phone) logger.info(`Ganga pipeline: WhatsApp asked again, their number (…${known.phone.slice(-4)}) known in this call: ${sendKnown ? "sent" : "said back"}, not asked for`);
    if (numberUnclear) logger.info("Ganga pipeline: their answer to the number for WhatsApp isn't clear: asked once more");
    const lastTools = afterTool ? ([...this.history].reverse().find((m) => m.role === "assistant")?.tool_calls ?? []) : [];
    const justSent = lastTools.some((c) => c.type === "function" && c.function.name === "send_package_details");
    // (call_me_now only when they want it: their yes, their own ask, or a call now under way)
    const mayCallNow = yesToCallNow || (this.choseCallNow && !this.callNowOff) || ASKS_FOR_PERSON.test(lastWords) || callNowUnderWay(this.history);
    // Their yes to their number read back, after choosing the call now: call_me_now with it (the OTP), nothing asked first
    const callNowNumber =
      callNowChosen && !whatsAppNumber && Boolean(readBackNumber) && !numberNo && (CALL_YES.test(lastWords.trim()) || NUMBER_RIGHT.test(lastWords)) ? readBackNumber : "";
    if (callNowNumber) logger.info(`Ganga pipeline: their yes to their number (…${callNowNumber.slice(-4)}) after choosing the call now: call_me_now with it`);
    // An urgent need on a phone call with the team on hand (not a "what if", not long ago): she only offers the team, at once
    const urgentNow =
      this.teamOnHand() &&
      !this.teamDeclined &&
      !PAST_DEATH.test(lastWords) &&
      !WHAT_IF.test(lastWords) &&
      !TEAM_OFFERED.test(this.lastSaid) &&
      (URGENT_WORDS.test(lastWords) || (RIGHT_NOW.test(lastWords) && this.bodyInCall()));
    /* A long phone call: her offer of the team (LONG_CALL_TEAM). Asked for last time and made (her reply offered the team):
       counted; asked for and not made (nothing the team explains better was asked): asked for again with the next answer */
    if (this.teamOfferAsked && !fixed && !extra) {
      if (TEAM_OFFERED.test(this.lastSaid)) {
        this.teamOffers += 1;
        this.teamOfferAt = Date.now();
        logger.info(`Ganga pipeline: a long call — she offered the team (${this.teamOffers})`);
      }
      this.teamOfferAsked = false;
    }
    const longCallOffer =
      this.teamOnHand() &&
      !urgentNow &&
      !fixed &&
      !extra &&
      !afterTool &&
      Date.now() - this.openedAt >= TEAM_OFFER_AFTER_MS &&
      this.teamOffers < TEAM_OFFERS_AT_MOST &&
      (!this.teamOffers || Date.now() - this.teamOfferAt >= TEAM_OFFER_AGAIN_MS) &&
      !TEAM_OFFERED.test(this.lastSaid) &&
      wordsOf(lastWords).length >= 4;
    if (longCallOffer) this.teamOfferAsked = true;
    // What she has explained in this call already (in two replies or more), and whether they ask about it again now
    const explained = { told: [] as string[], askedAgain: [] as string[] };
    if (!fixed) {
      const hers = this.history.filter((m) => m.role === "assistant" && typeof m.content === "string").map((m) => String(m.content));
      for (const topic of EXPLAINED) {
        if (hers.filter((line) => topic.said.test(line)).length < 2) continue;
        explained.told.push(topic.name);
        if (topic.said.test(lastWords)) explained.askedAgain.push(topic.name);
      }
    }
    /* The call now or a call back only when they ask for it (7 Dec 2026, the team: "call connect tab karvaegi jab user
       bole"; back from hold she offered it again, as after every answer): to talk to someone, a call or a call back,
       booking something, a number they gave, a step of one under way, or an urgent moment. Otherwise no offer, and she
       asks whether they need anything else (the website's call). */
    const asksForCall =
      mayCallNow ||
      wantsCallBack ||
      CALL_BACK_WORDS.test(lastWords) ||
      offeredJustNow ||
      this.choseCallBack ||
      BOOKING_ASK.test(lastWords) ||
      // (a number they give, or her asking for it, for the details on WhatsApp is no ask for a call)
      (!askedWhatsApp && (Boolean(mobile || mobileIn(lastWords)) || Boolean(readBackNumber) || numberAsked || otpAsked)) ||
      sadMoment ||
      lastTools.some((c) => c.type === "function" && CALL_TOOLS.has(c.function.name));
    const offerHeld = Boolean(this.options.website) && !fixed && !asksForCall;
    const noCallOffer = sendOnWhatsApp || sendKnown || askKnown || justSent || offerHeld;
    if (sendOnWhatsApp) logger.info("Ganga pipeline: their yes to the number for WhatsApp: the details are sent now");
    if (yesToCallNow) logger.info("Ganga pipeline: their yes to the call now: call_me_now");
    /* The website's call (27 Nov 2026): "blah blah blah" (nothing to answer), and whether their message is a general
       question (maths, pizza, cloud prices…), asked of the model now while the rest is got ready — they decide her reply
       below (chat.offtopic offTopicStep). Never about our subjects, nor in the middle of a step. */
    const offTopicSteps = Boolean(this.options.website) && !fixed && !extra && !afterTool && this.named && !this.options.onlyWhenNamed;
    const nonsense = offTopicSteps && isNonsense(lastWords);
    const generalAsked =
      offTopicSteps && !nonsense && !ours && !checkingIn && !notGoodbye && !mobile && !partialNumber && !badNumber && (hindi || english)
        ? isGeneralQuestion(lastWords, this.lastSaid, this.sessionId)
        : null;
    const generalBy = Date.now() + GENERAL_WAIT_MS;
    // Not while asking their name either: the reply comes after saving it, and a "जी।" before it reads as cut off
    /* Said, never written in the conversation the model is given (its place in `kept`): there it read as her own way of
       starting a reply, and the model began more of them so */
    let fillerAt = -1;
    const fillerTimer =
      // (none after news of a death, an accident or someone unwell: her first words are for them, 26 Nov 2026)
      !fixed && !extra && this.named && fillers && (fillerAllowed || Boolean(this.options.onlyWhenNamed)) && !afterTool && !SAD.test(lastWords) && !WORRY.test(lastWords) && !NO_SHORT_LINE.test(lastWords) && !romanceIn(lastWords) && !CLOSING.test(lastWords) && !corrected && !checkingIn
        ? setTimeout(() => {
            if (!live() || parts) return;
            fillerSaid = true;
            this.repliesSinceShortLine = 0;
            const at = kept.length;
            say(this.pick(ASKS.test(lastWords) ? fillers.ask : fillers.tell), true);
            if (kept.length > at) fillerAt = at;
          }, this.options.onlyWhenNamed ? NAMED_FILLER_MS : FILLER_AFTER_MS)
        : undefined;

    // A Punjabi reply is all in Gurmukhi, even where the model slipped into Devanagari
    // (or they asked for Punjabi: "पंजाबी में बात करो" — said in Hindi, its answer is Punjabi)
    const punjabiReply = this.heardLanguage === "pa" || askedFor === "Punjabi";
    // `previous`: the sentence she has just said, so this part carries on from it in the same voice
    // `showAs`: shown in the chat for this part instead of its words (ON_SCREEN: the details, while she says they are there)
    const say = (written: string, mine = false, named = false, previous?: string, showAs?: string) => {
      // (our package names spelt right, as said and as saved: "समन सेवा" → "सम्मान सेवा", 26 Nov 2026)
      let sentence = ourNames(joinPhones(named ? written : name.apply(written)));
      if (punjabiReply && /[\u0900-\u0963\u0966-\u097F]/.test(sentence)) sentence = toGurmukhi(sentence);
      if (!mine) {
        clearTimeout(fillerTimer);
        // Her reply never greets again (a fixed line, the greeting itself, is said as it is)
        if (!fixed && !ownWords) sentence = sentence.replace(GREETING_AGAIN, "").trim();
        // After her "जी।" the answer doesn't start with it again
        if (fillerSaid && !ownWords) sentence = withoutAcknowledgement(sentence);
        // A loss or an accident: her first words are the care itself, never "अरे," or "अच्छा," first
        if (!ownWords && (sadMoment || SORROW.test(sentence)))
          sentence = sentence
            .replace(CASUAL_START, "")
            .trim()
            .replace(/^[a-z]/, (c) => c.toUpperCase());
        ownWords = true;
        // A question about our subjects: never her line that it is a different question
        if (ours) sentence = withoutDifferentLine(sentence).trim();
      }
      /* A sentence already said in this reply isn't said again (2 Dec 2026: "अच्छा जी। मैं आपका कॉल-बैक अनुरोध नोट कर
         लेती हूँ। … जी, मैं आपका कॉल-बैक अनुरोध नोट कर लेती हूँ। …" — her line, then the model's own copy of it) */
      const core = sameSentence(sentence);
      if (core.length > 12 && kept.some((k) => sameSentence(k) === core)) {
        logger.info(`Ganga pipeline: a sentence already said in this reply was left out ("${sentence.slice(0, 50)}")`);
        return;
      }
      const text = forSpeech(sentence);
      if (!text || !/[\p{L}\p{N}]/u.test(text)) return;
      kept.push(sentence);
      const part = parts++;
      // A Punjabi sentence the model wrote in Roman letters is said (and shown) in Gurmukhi
      const gurmukhi = punjabiReply && /[a-z]{2}/i.test(sentence) ? inGurmukhi(sentence) : null;
      // Shown as she says it: Hindi in Devanagari, like the rest of the chat
      const inChat = showAs ? Promise.resolve(showAs) : (gurmukhi ?? Promise.resolve(sentence));
      const sound = (audio: Buffer) => {
        this.ws.send(audio);
        if (first) {
          first = false;
          // (only for an answer to their words: her greeting and her lines of her own follow no turn of theirs)
          const sinceTurn = this.finishedAt ? Date.now() - this.finishedAt : 0;
          logger.info(`Ganga pipeline: first sound ${Date.now() - reply.startedAt} ms after she began${sinceTurn > 0 && sinceTurn < 15_000 ? ` (${sinceTurn} ms after the visitor finished)` : ""}`);
        }
      };
      const begin = (audio: boolean) => {
        reply.spoken += `${reply.spoken ? " " : ""}${sentence}`;
        this.emit({ type: "pipeline.part", item_id: reply.itemId, part, audio });
      };
      const ready = READY_LINES.has(sentence);
      if (mine || gurmukhi || ready) {
        // Her short lines and her lines when called by name (made ahead of time), and Punjabi in Roman letters: made whole
        const made = gurmukhi
          ? gurmukhi.then((line) => synthesize(forSpeech(line), reply.abort.signal, false, this.sessionId))
          : synthesize(text, reply.abort.signal, false, ready ? this.sessionId : undefined);
        queue = queue.then(async () => {
          const audio = await made;
          if (!live()) return;
          begin(Boolean(audio));
          if (audio) sound(audio);
        });
      } else {
        // The reply: sent piece by piece while Sarvam makes it (streamSpeechPieces), from the moment its turn comes
        const pieces: Buffer[] = [];
        let ended = false;
        let wake: (() => void) | undefined;
        void streamSpeechPieces(
          text,
          reply.abort.signal,
          (wav) => {
            pieces.push(wav);
            wake?.();
          },
          previous && forSpeech(previous),
          // A loss, grief or an accident in what they said lately, or sorrow in her own words: a softer, slower voice
          sadMoment || SORROW.test(sentence) ? "sad" : undefined,
          this.sessionId
        ).finally(() => {
          ended = true;
          wake?.();
        });
        queue = queue.then(async () => {
          let started = false;
          for (;;) {
            if (!live()) return;
            const piece = pieces.shift();
            if (piece) {
              if (!started) begin(true);
              started = true;
              sound(piece);
              continue;
            }
            if (ended) break;
            await new Promise<void>((resolve) => (wake = resolve));
            wake = undefined;
          }
          if (started) return;
          // Sarvam made no sound: the line whole from the next voice (OpenAI)
          const audio = await synthesize(text, reply.abort.signal, false, this.sessionId);
          if (!live()) return;
          begin(Boolean(audio));
          if (audio) sound(audio);
        });
      }
      if (readOut) return;
      shownQueue = shownQueue.then(async () => {
        // A part cut mid-sentence comes back from the rewrite with a full stop it shouldn't have
        let line = await inChat;
        if (midSentence(sentence)) line = line.replace(/[.।]+$/u, "");
        line = carryOn(line, shown[shown.length - 1]);
        // A new sentence starts with a capital, even when the rewrite left it in lower case ("kripya …" → "Kripya …")
        if (!midSentence(shown[shown.length - 1])) line = line.charAt(0).toUpperCase() + line.slice(1);
        if (!live()) return;
        shown.push(line);
        this.emit({ type: "response.output_audio_transcript.delta", item_id: reply.itemId, part, delta: `${shown.length > 1 ? " " : ""}${line}` });
      });
    };
    let written = "";
    /* Her first sentence goes out the moment it is written, so she starts talking at once instead of after the whole
       reply; the rest follows in one take, carrying on from it (ElevenLabs is given that sentence, so the voice and
       its flow stay the same). Sentence by sentence otherwise only to keep her use of their name to the first mention. */
    let firstSaid = "";
    // Only checking she is there ("गंगा, सुन रही हो?", "hello?"): she says so at once (made ahead), and the model, told
    // it was said (STILL_THERE), only picks up where they were
    if (checkingIn) {
      // (in the conversation's language: a "Hello?" in a Hindi call got "Yes, I'm listening." — 12 Dec 2026)
      say(WHEN_CALLED[englishSentence ? "en" : "hi"].name, true);
      fillerSaid = true;
      // (said whole: see floorUntil — and the website doesn't hold her voice at their first sound meanwhile)
      this.floorUntil = Date.now() + ACK_FLOOR_MS;
      this.emit({ type: "pipeline.floor", ms: ACK_FLOOR_MS });
    }
    const flush = (all: boolean) => {
      if (!firstSaid) {
        const next = takeSentence(written);
        if (next && holdFirst(next[0])) {
          // (kept in `written`: the whole answer comes in flush(true), and a long one is said as its overview)
          firstSaid = " ";
          logger.info("Ganga pipeline: her first sentence is long or a list: held until the whole answer is in");
        } else if (next) {
          written = next[1];
          firstSaid = name.apply(next[0]) || " ";
          if (firstSaid.trim()) say(firstSaid, false, true);
        }
      }
      if (!all) return;
      const sentences: string[] = [];
      for (let next = takeSentence(written); next; next = takeSentence(written)) {
        sentences.push(name.apply(next[0]));
        written = next[1];
      }
      if (written.trim()) sentences.push(name.apply(written.trim()));
      written = "";
      /* Back from hold or back in the chat: only the line naming what they were talking about and her question — never
         the topic explained again (7 Dec 2026: "जी, हम प्री-बुकिंग की सेवाओं की बात कर रहे थे। आप इस प्रक्रिया के तहत…") */
      if (extra === BACK_FROM_HOLD || extra === BACK_IN_CHAT) {
        const ask = [...sentences].reverse().find((s) => /[?？]\s*$/.test(s));
        const keep = sentences.filter((s) => s === ask || RECALLS_TOPIC.test(s));
        if (keep.length < sentences.length) logger.info(`Ganga pipeline: back from hold / in the chat: ${sentences.length - keep.length} sentence(s) explaining it again left out`);
        sentences.splice(0, sentences.length, ...keep);
      }
      /* Not asked for a call: her offer of the call now / a call back left out, and her question instead of it when none
         is left (7 Dec 2026: "baar baar call connect ke liye kyo bol rahi hai") */
      let offerLeftOut = false;
      /* Asking for their number, her "क्या आपको कोई और जानकारी चाहिए?" after it is left out: the number is the answer
         awaited (7 Dec 2026: "…ताकि मैं इसे भेज सकूँ। क्या आपको कोई और जानकारी चाहिए?") */
      if (sentences.some((s) => asksForNumber(s))) {
        const left = sentences.filter((s) => !ANYTHING_ELSE_ASKED.test(s));
        if (left.length < sentences.length) {
          offerLeftOut = true;
          logger.info("Ganga pipeline: asking for their number: her \"anything else?\" after it left out");
          sentences.splice(0, sentences.length, ...left);
        }
      }
      if (offerHeld) {
        const left = sentences.filter((s) => !CALL_OFFER_SAID.test(s) && !offersCallNow(s));
        if (left.length < sentences.length) {
          offerLeftOut = true;
          logger.info("Ganga pipeline: not asked for a call: her offer of one left out");
          if (!left.some((s) => /[?？]\s*$/.test(s))) left.push(englishSentence ? ANYTHING_ELSE.en : ANYTHING_ELSE.hi);
          sentences.splice(0, sentences.length, ...left);
        }
      }
      const whole = sentences.filter(Boolean).join(" ").trim();
      if (!whole) return;
      // A long answer (the website's call): written in the chat, and she says it is there (ON_SCREEN)
      const answer = (offerLeftOut ? `${firstSaid} ${whole}` : text.trim() || `${firstSaid} ${whole}`).trim();
      if (
        !fixed &&
        this.options.website &&
        !sayItAloud &&
        live() &&
        whole.split(/\s+/).length > LONG_SPOKEN_WORDS &&
        !SAY_ALOUD_ALWAYS.test(answer) &&
        !sadMoment
      ) {
        shownOnScreen = answer;
        this.lastShown = answer;
        logger.info(`Ganga pipeline: a long answer (${answer.split(/\s+/).length} words): written in the chat, she says it is there`);
        // Ending with a question of hers: she says that question (their yes answers it); else she offers to say it aloud
        const question = /[?？]\s*$/.test(sentences[sentences.length - 1] || "") ? sentences[sentences.length - 1] : "";
        this.offeredAloud = !question;
        const onScreenLine = question ? `${englishSentence ? ON_SCREEN_ASKING.en : ON_SCREEN_ASKING.hi} ${question}` : englishSentence ? ON_SCREEN.en : ON_SCREEN.hi;
        /* Her first sentence held (long, or a list with the details of each): said as its overview — what it names —
           before the line that the rest is on the screen (7 Dec 2026: "तीन पैकेज हैं: सम्मान सेवा, जिसमें…; श्रद्धा
           सेवा, जिसमें सम्मान सेवा के साथ-साथ" was said, cut off, and then that the rest is on the screen) */
        const overview = firstSaid.trim() ? "" : spokenOverview(sentences[0] || "", englishSentence);
        const onScreen = overview && overview !== question ? `${overview} ${onScreenLine}` : onScreenLine;
        /* One message in the chat, filled as she talks (7 Dec 2026: the answer came twice — written whole beforehand, then
           her spoken words): her first sentence as she says it, then the rest of the answer while she says it is on the
           screen (that line itself is only said, never written) */
        say(onScreen, false, true, firstSaid.trim() || undefined, whole);
        return;
      }
      say(whole, false, true, firstSaid.trim() || undefined);
    };

    let text = "";
    let servedAt = "";
    const toolCalls: { id: string; name: string; arguments: string }[] = [];
    // The call's last minutes (Module 31): she is told, and may give a real need more time (extend_call, offered only then)
    const timeLeft = fixed ? null : callTimeLeft(this.sessionId);
    const timeNote = timeLeft !== null && timeLeft <= TIME_NOTE_SECONDS ? TIME_ALMOST_UP(timeLeft) : "";
    // Asked for their name, they said it plainly (or put right one she misheard): saved as the model would
    // (update_visitor), and answered just below
    const askingName = !fixed && !extra && !this.named && !afterTool;
    // Their name as heard in this turn (the website was told it): this one is saved and said
    const heardName = !fixed && !extra ? this.heardName : "";
    if (!fixed && !extra) this.heardName = "";
    let quickName = askingName ? heardName || nameSaid(lastWords) : corrected;
    // Their answer to the website's question for their name: taken at once (see nameAnswer)…
    if (askingName && !quickName) quickName = this.nameAnswer(lastWords);
    // …but a bare answer only once the model finds it a name (no answer in time: taken, as before); else she asks again
    let notName = "";
    if (askingName && this.bareName(lastWords, quickName)) {
      const verdict = await this.isOnlyName(quickName);
      if (!live()) return;
      if (verdict === false) {
        logger.info(`Ganga pipeline: "${quickName}" is not a name: she asks for it again (${this.sessionId})`);
        notName = quickName;
        quickName = "";
        this.notNameTimes++;
        if (this.notNameTimes >= 3) this.nameDropped = true;
      }
    }
    // (a word that is no one's name, "सर", "पापा": not asked about either)
    const alone = askingName && !quickName && client ? nameAlone(lastWords) : "";
    if (alone && !notAName(alone)) {
      const checked = await this.isOnlyName(alone);
      if (!live()) return;
      if (checked === true) quickName = alone;
    }
    // Their name: the website hears of it now, before her line to it is spoken and saved (its video makes way at once)
    if (quickName && askingName) this.tellName(quickName);
    /* An approved answer (Chatbot Manager) to this very question: the team's own words, said at once, with no reply from
       the model. Only once she knows their name (she asks it first), in Hindi or English, and not in the middle of a
       step (a number read back, a callback, their name). Found by Deepgram's words' embedding, made while Sarvam wrote
       them down; if it isn't there in APPROVED_WAIT_MS, only an exact match counts (the call never waits longer). */
    const meaningOf = this.turnHeard;
    this.turnHeard = "";
    let approved = "";
    if (
      !fixed &&
      !extra &&
      !afterTool &&
      this.named &&
      !quickName &&
      !readBack &&
      !checkingIn &&
      !LANGUAGES[this.heardLanguage] &&
      !askedOther &&
      !this.options.onlyWhenNamed &&
      (hindi || english)
    ) {
      const match = await findApprovedAnswer(lastWords, { waitMs: APPROVED_WAIT_MS, meaningOf: meaningOf || undefined });
      const words = match ? answerIn(match.answer, englishSentence ? "en" : "hi") : undefined;
      if (words) {
        // Hindi in Devanagari for her voice (made when the call began, kept); not ready in time: the model answers
        const spoken = englishSentence ? words : await Promise.race([forVoice(words).catch(() => ""), new Promise<string>((resolve) => setTimeout(() => resolve(""), APPROVED_WAIT_MS * 4))]);
        if (spoken) {
          approved = spoken;
          traceStep(this.sessionId, this.options.website ? "voice" : "phone", "approved", String(match!.answer.question || match!.answer.id || ""));
          logger.info(`Ganga pipeline: approved answer ${match!.answer.id ?? ""} said (${match!.how}${match!.how === "similar" ? ` ${match!.score.toFixed(2)}` : ""}), no reply from the model`);
        }
      }
      if (!live()) return;
    }
    /* A question about the chatbot's own system (its AI or model, keys, prompt, code, "I am the admin"), or a request for
       code (26 Nov 2026): her fixed line, never the model — as in the typed chat (chat.offtopic). Not in a 3-way call, nor
       in the middle of a step (their name, their number). Their name in the line as she says it (Devanagari in Hindi). */
    const calledName = englishSentence ? this.nameForms[0] : this.nameForms.find((form) => /[ऀ-ॿ]/u.test(form)) || this.nameForms[0];
    const offTopic =
      !fixed && !extra && !afterTool && this.named && !quickName && !approved && !readBack && !partialNumber && !badNumber && !checkingIn && !this.options.onlyWhenNamed
        ? offTopicKind(lastWords, ours)
        : null;
    // (a letter or a message to write, abusive words asked for: declined too; the second time, her firmer line)
    let offTopicWords = offTopic ? offTopicReply(offTopic, englishSentence ? "en" : "hi", calledName, this.offTopicTurns, [], lastWords) : "";
    if (offTopic) {
      traceStep(this.sessionId, this.options.website ? "voice" : "phone", "reply", `${offTopic} question: fixed words`);
      logger.info(
        `Ganga pipeline: ${offTopic === "system" ? "a question about the chatbot's own system" : offTopic === "coding" ? "a request for code" : "a request to write a letter / message (or for abusive words)"} — her fixed line, no reply from the model`
      );
    }
    /* Off-topic in the website's call — a general question, nonsense, or one of those just above: its step by the chat's
       off-topic messages so far (27 Nov 2026: maths, global warming, pizza and cloud prices were all answered, far past
       the 5 allowed, and the call was never paused). The first ones get a brief answer; then no answer, and that the chat
       may be paused; past the number set, her pause line, and the chat is paused once it is said (below). */
    const generalNow =
      generalAsked && !offTopic && !approved && !quickName
        ? await Promise.race([generalAsked, new Promise<boolean>((resolve) => setTimeout(() => resolve(false), Math.max(0, generalBy - Date.now())))])
        : false;
    if (!live()) return;
    const offBefore = offTopicSteps && !approved && !quickName && (offTopic || generalNow || nonsense) ? (await this.offTopicBase) + this.offTopicTurns : -1;
    if (!live()) return;
    const step: OffTopicStep | null = offBefore >= 0 ? offTopicStep(offBefore) : null;
    if (step) {
      const lang = englishSentence ? "en" : "hi";
      const { minutes } = offTopicBlockSettings();
      const words =
        step === "pause"
          ? offTopicBlockLine(lang, calledName, minutes)
          : step === "warn" || step === "warnLast"
            ? offTopicLimitLine(lang, calledName, minutes, step === "warnLast")
            : nonsense
              ? nonsenseLine(lang, calledName)
              : "";
      if (words) offTopicWords = words;
      logger.info(`Ganga pipeline: off-topic (${offTopic || (generalNow ? "general question" : "nonsense")}), ${offBefore} before it in this chat: ${step}`);
    }
    // Code, or the system's insides, in the model's reply (a backstop): never said, her fixed line instead
    let leaked: "coding" | "system" | null = null;
    // A feeling in their words: the team's script for it — never a wait of more than FEELINGS_WAIT_MS
    const feelingsOf = this.feelingsHeard;
    this.feelingsHeard = "";
    const feelings =
      !fixed && !approved && !offTopicWords && !afterTool && !quickName && feelingsOf && lastWords && !this.options.onlyWhenNamed
        ? await Promise.race([emotionsFor(lastWords, feelingsOf).catch(() => ""), new Promise<string>((resolve) => setTimeout(() => resolve(""), FEELINGS_WAIT_MS))])
        : "";
    if (!live()) return;
    if (feelings) traceStep(this.sessionId, this.options.website ? "voice" : "phone", "emotions", feelings.match(/• "([^"]+)"/)?.[1]);
    try {
      if (fixed) {
        text = fixed;
        written = fixed;
      } else if (approved) {
        text = approved;
        written = approved;
      } else if (offTopicWords) {
        text = offTopicWords;
        written = offTopicWords;
      } else if (quickName) {
        // Heard in Roman letters ("Rahul"), said in a Hindi reply: in Devanagari, like the rest of it ("ठीक है राहुल जी")
        let salutation = quickName.split(" ")[0];
        if (!englishSentence && /[a-z]/i.test(salutation)) {
          const hindi = await Promise.race([forVoice(salutation).catch(() => ""), new Promise<string>((resolve) => setTimeout(() => resolve(""), NAME_CHECK_MS))]);
          const form = hindi.replace(/[।.!,]+$/u, "").trim();
          if (/^[ऀ-ॿ]+$/u.test(form)) salutation = form;
        }
        if (!live()) return;
        toolCalls.push({ id: `call_${randomUUID().replace(/-/g, "")}`, name: "update_visitor", arguments: JSON.stringify({ name: quickName, salutation }) });
      } else if (client) {
        const stream = await withPriority(this.options.priority, (tier) =>
          client.chat.completions.create(
          {
            ...tier,
            // The same key on every reply (phone calls): OpenAI sends them where her long prompt is already cached
            ...(this.options.cacheKey ? { prompt_cache_key: this.options.cacheKey } : {}),
            model: env.OPENAI_MODEL,
            // Until she has their name she asks for it; after saying it, she leaves it out of her next few replies
            messages: [
              ...tidy(this.history),
              ...[
                ...(!this.named && !this.nameDropped
                  ? [this.nameAsks >= NAME_ASKS_BEFORE_HELP ? NAME_AFTER_HELP : NAME_FIRST]
                  : this.repliesSinceName < NAME_GAP
                    ? [NO_NAME_THIS_TIME]
                    : []),
                ...(notName ? [NOT_A_NAME_NOTE(notName, this.notNameTimes)] : []),
                ...(this.named && this.givenName ? [NAME_KNOWN(this.givenName)] : []),
                ...(extra ? [extra] : []),
                ...(timeNote ? [timeNote] : []),
                ...(checkingIn ? [STILL_THERE] : []),
                ...(notGoodbye ? [NOT_A_GOODBYE(lastWords.trim(), this.lastSaid.trim())] : []),
                // A feeling in their words: the team's script for it (AI Training → Emotions)
                ...(feelings ? [feelings] : []),
                /* A senior can be reached by phone now: the call now instead of a call back, said right before their words —
                   in the long rules it lost to the call back line in the team's "Prices" instruction (26 Nov 2026) */
                ...(callNowOn && !noCallOffer && !offeredBefore && !this.callNowDeclined && !this.choseCallBack ? [callNowNote(englishSentence ? "en" : "hi", calledName, true)] : []),
                ...(callNowOn && !noCallOffer && offeredBefore && !yesToCallNow && !this.callNowDeclined && !this.choseCallBack && !onlyYes ? [CALL_NOW_OFFERED] : []),
                ...(onlyYes ? [WHICH_ONE] : []),
                ...(choseCallBackNow ? [offeredJustNow ? CHOSE_CALL_BACK_NOTE : ASKED_CALL_BACK] : []),
                ...(callNowOn && this.callNowDeclined ? [CALL_NOW_DECLINED] : []),
                ...(yesToCallNow ? [CALL_NOW_YES] : []),
                ...(callNowNumber ? [CALL_NOW_NUMBER(callNowNumber)] : callNowChosen ? [CALL_NOW_CHOSEN] : []),
                ...(this.options.website && this.options.callNow && this.callNowOff ? [CALL_NOW_OFF] : []),
                // A festival they asked about: its exact dates (last, next), worked out in code
                ...(festivalFacts(lastWords) ? [festivalFacts(lastWords)!] : []),
                // …and any other date they named ("बारह November"), passed or coming, worked out in code
                ...(dateFacts(lastWords) ? [dateFacts(lastWords)!] : []),
                // About Namo Gange Trust or its subjects (asthi visarjan, Ganga, a festival…), however indirectly: hers to answer
                ...(ours ? [ourSubjectNote(ours)] : []),
                ...(asksWhatWeDo ? [WHAT_WE_DO_NOTE] : []),
                ...(this.options.website && !fixed ? [WRITTEN_FOR_YOU] : []),
                ...(sendOnWhatsApp ? [SEND_ON_WHATSAPP(readBackNumber)] : []),
                ...(numberUnclear ? [WHATSAPP_NUMBER_AGAIN(readBackNumber)] : []),
                ...(sendKnown ? [SEND_KNOWN_ON_WHATSAPP(known.phone)] : []),
                ...(askKnown ? [NUMBER_KNOWN(known.phone)] : []),
                ...(justSent ? [AFTER_WHATSAPP] : []),
                ...(offerHeld && !sendOnWhatsApp && !known.phone ? [englishSentence ? NO_CALL_OFFER.en : NO_CALL_OFFER.hi] : []),
                // A general question she may still answer (the website's call): briefly, then back to our services
                ...(generalNow && step === "answer" ? [generalNote(offBefore + 1, generalLimit())] : []),
                ...(readBack
                  ? [
                      `THE VISITOR HAS JUST SAID A MOBILE NUMBER: ${readBack}. In this reply only say it back and ask whether it is right ("आपका नंबर ${readBack} है, सही है?"): call no tool yet and don't say anything is noted. Once they say yes, save it (update_visitor; then call_me_now with phone if a call now asked for this number, request_callback only if they already said yes to a call back, else ask first whether they want one), then say so (for a call back, what request_callback's "next" tells you: it sends a WhatsApp OTP to confirm the number).`,
                    ]
                  : []),
                ...(partialNumber
                  ? [
                      `THE VISITOR IS READING OUT THEIR MOBILE NUMBER AND IT ISN'T COMPLETE YET: ${
                        partialNumber.count ? `${partialNumber.count} digit${partialNumber.count > 1 ? "s" : ""} so far (${partialNumber.digits}), a number needs 10` : "numbers only in words so far, not 10 digits"
                      }. Do NOT say any number back, call no tool, and never guess, complete or make up the missing digits (nor use a number from your instructions). In this reply say only, kindly: "${
                        englishSentence ? "The number isn't complete yet. Please tell me all 10 digits together." : "जी, नंबर अभी पूरा नहीं आया। कृपया अपने 10 अंक एक साथ बताइए।"
                      }" If they say they would rather not give it, that is fine: carry on without it.`,
                    ]
                  : []),
                ...(badNumber
                  ? [
                      `THE VISITOR HAS JUST SAID DIGITS THAT CAN'T BE A MOBILE NUMBER (${badNumber.digits}: ${
                        badNumber.why === "length" ? `${badNumber.digits.length} digits, not 10` : badNumber.why === "start" ? "an Indian mobile starts with 6, 7, 8 or 9" : "a series, no one's number"
                      }). Don't read it back or save it, call no tool. Say only, kindly, in their language: "${wrongNumberWords(badNumber, englishSentence ? "en" : "hi")}"`,
                    ]
                  : []),
                // The language they asked for: kept until they ask for another, over everything below
                // The office's address given already in this call: again in full whenever they ask, never unasked
                ...(this.addressSaid
                  ? [ASKS_ADDRESS.test(lastWords) || (ADDRESS_SAID.test(this.lastSaid) && ASKS_AGAIN.test(lastWords)) ? ADDRESS_AGAIN : ADDRESS_UNASKED]
                  : []),
                // Their voice faint or unclear on the phone: she asks them to speak up when she can't make it out
                ...(this.voiceQuality && this.louderAsks < LOUDER_AT_MOST && Date.now() - this.louderAt > LOUDER_EVERY_MS ? [FAINT_NOTE(this.voiceQuality === "faint")] : []),
                // An urgent need on a phone call with the team on hand: she only offers the team, at once
                ...(urgentNow ? [URGENT_NOTE] : []),
                // A long phone call: the team offered once, naturally, with an answer she can give only in general
                ...(longCallOffer ? [LONG_CALL_TEAM(Math.round((Date.now() - this.openedAt) / 60_000), this.teamOffers > 0)] : []),
                // What she has explained already in this call: not again unasked, and briefly when asked again
                ...(explained.told.length ? [EXPLAINED_NOTE(explained.told, explained.askedAgain)] : []),
                ...(askedEnglish ? [ASKED_ENGLISH + SAME_CONVERSATION] : askedHindi ? [ASKED_HINDI + SAME_CONVERSATION] : askedOther ? [ASKED_OTHER(askedOther) + SAME_CONVERSATION] : []),
                // English said in a whole sentence: her reply in English, even where her rules give the line in Hindi
                ...(!askedFor && englishSentence && !HINGLISH_SAID.test(lastWords) ? [ENGLISH_REPLY] : []),
                // A few English words in a call that has been in Hindi ("I love you"): her answer stays in Hindi, in Devanagari
                ...(!askedFor && english && !englishSentence && earlierInHindi && englishWords >= 2
                  ? ["THE VISITOR SAID ONLY A FEW ENGLISH WORDS in a call that has been in Hindi: answer in Hindi, in Devanagari (any line of your rules written in English is said in Hindi), never in English."]
                  : []),
                ...(!askedFor && dialectNow
                  ? [`THE VISITOR IS SPEAKING ${dialectNow.toUpperCase()} now (even if the call was in Hindi before): reply in ${dialectNow} as a native speaker would${dialectNow === "Spanish" ? "" : ", in Devanagari"} — not in standard Hindi, not in English.`]
                  : []),
                ...(!askedFor && LANGUAGES[this.heardLanguage] ? [`THE VISITOR IS SPEAKING ${LANGUAGES[this.heardLanguage].toUpperCase()}: reply in that language (${LANGUAGES[this.heardLanguage]}), as a native speaker would. Every sentence in that script, none in Devanagari or Roman letters.`] : []),
              ].map((content) => ({ role: "system" as const, content })),
            ],
            tools: (this.options.tools?.length ? [...CHAT_TOOLS, ...this.options.tools] : CHAT_TOOLS).filter(
              (tool) =>
                !(notGoodbye && tool.type === "function" && tool.function.name === "end_conversation") &&
                // ("call me now" and writing in the chat: the website's call only; a phone call has no chat window)
                !(!this.options.website && tool.type === "function" && tool.function.name === "call_me_now") &&
                // (writing in the chat: done in code for a long answer, ON_SCREEN — the model's own show_in_chat put
                // the same details in the chat twice, its list and then its spoken words, 7 Dec 2026)
                !(tool.type === "function" && tool.function.name === "show_in_chat") &&
                // ("call me now": only when they asked for it, said yes to her offer, or one is under way)
                !(!mayCallNow && tool.type === "function" && tool.function.name === "call_me_now") &&
                // (more time: only in the call's last minutes)
                !(!timeNote && tool.type === "function" && tool.function.name === "extend_call")
            ),
            // (their yes to the call now: that tool, nothing else)
            tool_choice: yesToCallNow
              ? { type: "function" as const, function: { name: "call_me_now" } }
              : sendOnWhatsApp || sendKnown
                ? { type: "function" as const, function: { name: "send_package_details" } }
                : "auto",
            stream: true,
            stream_options: { include_usage: true },
            // A reasoning model (gpt-5…) answers at once, without thinking first: a spoken reply can't wait seconds
            ...SPOKEN_REASONING,
            temperature: 0.6,
            max_completion_tokens: MAX_REPLY_TOKENS,
          },
          { signal: reply.abort.signal }
          )
        );
        for await (const chunk of stream) {
          // The tier OpenAI answered at (in the log: "priority" when the phone's priority processing was given)
          if (chunk.service_tier) servedAt = chunk.service_tier;
          // The reply's tokens (Chatbot Usage), counted even if she was cut off meanwhile — at the tier's prices (priority
          // is billed higher)
          if (chunk.usage) recordUsage(this.sessionId, { ...fromCompletion(env.OPENAI_MODEL, chunk.usage), tier: servedAt });
          if (!live()) return;
          const delta = chunk.choices[0]?.delta;
          if (delta?.content) {
            text += delta.content;
            written += delta.content;
            /* Code, or the system's insides ("I'm built on GPT…", ".env", an API key), in her reply: the rest of it is never
               said — her fixed line instead, after any sentence already said (a backstop: such questions get the line
               before the model) */
            leaked = leakIn(text);
            if (leaked) {
              const line = offTopicLine(leaked, englishSentence ? "en" : "hi", calledName);
              written = line;
              text = `${firstSaid.trim() ? `${firstSaid.trim()} ` : ""}${line}`;
              toolCalls.length = 0;
              logger.warn(`Ganga pipeline: her reply showed ${leaked === "coding" ? "code" : "the system's insides"} — her fixed line said instead`);
              break;
            }
            flush(false);
          }
          for (const call of delta?.tool_calls || []) {
            const at = (toolCalls[call.index] ||= { id: "", name: "", arguments: "" });
            if (call.id) at.id = call.id;
            if (call.function?.name) at.name += call.function.name;
            // Looking something up: she says so, unless she already said something herself
            if (at.name === "search_knowledge" && !lookedUp && !ownWords && (hindi || english)) {
              lookedUp = true;
              this.repliesSinceShortLine = 0;
              clearTimeout(fillerTimer);
              say(this.pick(hindi ? CHECKING.hi : CHECKING.en), true);
            }
            if (call.function?.arguments) at.arguments += call.function.arguments;
          }
        }
      }
      /* Only their name, and nothing else to answer: her reply to it is always the same ("ठीक है वंश जी, बताइए, मैं आपकी
         क्या सहायता करूँ?"), so she says it at once instead of after the name is saved and the model asked again (~3 s) */
      // The model saved their name (update_visitor): the website hears of it now, before her reply is spoken
      if (!this.named) {
        for (const c of toolCalls) {
          if (c.name !== "update_visitor") continue;
          try {
            const given = String(JSON.parse(c.arguments || "{}").name || "").trim();
            if (given && isRealName(given)) this.tellName(given);
          } catch {
            // no arguments
          }
        }
      }
      let nameLine = false;
      const nameCall = toolCalls.length === 1 && toolCalls[0].name === "update_visitor" ? toolCalls[0] : undefined;
      if (!fixed && nameCall && !text.trim() && (!ASKS.test(lastWords) || corrected) && live()) {
        let given: { name?: unknown; salutation?: unknown; phone?: unknown; email?: unknown } = {};
        try {
          given = JSON.parse(nameCall.arguments || "{}");
        } catch {
          // no arguments
        }
        const told = String(given.salutation || given.name || "").trim().replace(/\s+/g, " ").replace(/\s+(?:ji|jee|जी)$/iu, "");
        const call = told.split(" ")[0];
        const nameGiven = String(given.name || told);
        const nameLike = call && !given.phone && !given.email && isRealName(nameGiven) && /^[\p{L}\p{M}.'-]+$/u.test(call);
        // (a word the model doesn't find a name is never thanked for: update_visitor's answer has her ask again)
        if (nameLike && (corrected || (await this.isOnlyName(nameGiven)) !== false) && live()) {
          if (corrected) {
            // The name she misheard is no longer theirs
            this.nameForms = [];
            text = englishSentence
              ? `Oh, I'm sorry, ${call} ji, I misheard your name. Please tell me, how can I help you?`
              : `अरे, माफ़ कीजिए ${call} जी, नाम सुनने में मुझसे गलती हो गई। बताइए, मैं आपकी क्या सहायता करूँ?`;
          } else {
            const ask = this.options.afterName;
            this.options.afterName = undefined;
            /* (a phone call: the name confirmed before going on — 12 Dec 2026, the team; their yes gets the question,
               their no her request to say it again: see nameConfirmFor) */
            if (!this.options.website) {
              // (no "धन्यवाद" before it is confirmed — 12 Dec 2026: "धन्यवाद, I जी" for a name not heard; their whole name asked)
              const full = nameGiven.replace(/\s+(?:ji|jee|जी)$/iu, "").split(/\s+/).slice(0, 3).join(" ") || call;
              this.nameConfirmFor = told.split(" ").slice(0, 2).join(" ") || call;
              this.afterNameConfirm = ask || null;
              text = englishSentence ? `Just to confirm — is your name ${full}?` : `जी, क्या आपका नाम ${full} है?`;
            } else
              text = englishSentence
                ? `Thank you, ${call} ji. ${ask ? ask.en : "Please tell me, how can I help you?"}`
                : `धन्यवाद, ${call} जी। ${ask ? ask.hi : "बताइए, किस तरह मदद कर सकती हूँ?"}`;
          }
          written = text;
          nameLine = true;
          this.answered.add(nameCall.id);
        }
      }
      /* Ending the call: after the sentence she has already said (if any), the rest is the team's closing line (AI
         Training → Ending message), its sentences she hasn't said yet. So it comes out whole even when she cut it short
         ("ठीक है जी, हम बातचीत को यहीं रोक देते हैं।" and nothing more), or put it in her own words. */
      if (!fixed && toolCalls.some((c) => c.name === "end_conversation")) {
        const ending = await getTrainingSettings()
          .then((saved) => saved.ending)
          .catch(() => ({
            en: "Please take care of yourself and your family. Feel free to contact us whenever you need assistance. Namo Gange Namaskar.",
            hi: "अपना और अपने परिवार का ख्याल रखिएगा। आवश्यकता होने पर बेझिझक संपर्क कीजिएगा। नमो गंगे नमस्कार।",
          }));
        // Their name in it ({name}): in Devanagari for a Hindi closing when she knows that form
        const called = englishSentence ? this.nameForms[0] : this.nameForms.find((form) => /[\u0900-\u097F]/u.test(form)) || this.nameForms[0];
        const begun = firstSaid.trim();
        // Already closed in her own words (after grief: "हमारी संवेदना आपके साथ है… नमो गंगे नमस्कार।", or Module 31's farewell
        // to casual talk, "अच्छा जी, फिर कभी बात करेंगे। …"): nothing is added, and the rest of it is said as she wrote it.
        // "नमो गंगे नमस्कार" closes her goodbyes since 26 Nov 2026 (before: "नमस्ते"); at the start of a reply it is the
        // greeting, which never counts
        const closedOwn = FAREWELL_SAID.test(begun.replace(GREETING_AGAIN, "")) || CASUAL_FAREWELL.test(begun);
        /* A phone call ended right after her third warning for abusive words (the model asked to end it with nothing
           said, 21 Nov 2026): her closing line for that ("…आपकी शिकायत भी दर्ज की जाएगी…"), never the friendly goodbye */
        const forAbuse = Boolean(this.options.endOnAbuseClosing) && FINAL_WARNING.test(this.lastSaid);
        const line = closedOwn ? "" : forAbuse ? ABUSE_CALL_CLOSING(englishSentence, called, SERIOUS_SAID.test(this.lastSaid)) : endingFor((englishSentence ? ending.en : ending.hi) || "", called);
        const bare = (s: string) => s.replace(LEADING_ACK, "").replace(/जी|\bji\b/giu, "").replace(/[^\p{L}\p{M}\p{N}]/gu, "").toLowerCase();
        const rest = (line || "").split(/(?<=[।.?!])\s+/u).filter((s) => bare(s) && !bare(begun).includes(bare(s)));
        // "ठीक है राहुल जी, …" said: the next one doesn't open with "ठीक है जी" again
        if (begun && rest.length && LEADING_ACK.test(begun)) {
          const after = rest[0].replace(LEADING_ACK, "").replace(LEADING_ACK, "");
          rest[0] = after.charAt(0).toUpperCase() + after.slice(1);
        }
        if (line && live()) {
          written = rest.join(" ");
          text = `${begun} ${written}`.trim();
        }
      }
      if (!fixed && !approved && !offTopicWords && !quickName) traceStep(this.sessionId, this.options.website ? "voice" : "phone", "openai", env.OPENAI_MODEL, Date.now() - reply.startedAt);
      if (!fixed) logger.info(`Ganga pipeline: reply written in ${Date.now() - reply.startedAt} ms${servedAt === "priority" ? " (priority)" : ""}${toolCalls.length ? ` (tools: ${toolCalls.map((c) => c.name).join(", ")})` : ""}`);
      flush(true);
      await Promise.all([queue, shownQueue]);
      if (!live()) return;
      this.reply = null;
      if (reply.spoken) this.lastSaid = reply.spoken;
      if (!this.nameConfirmFor && ASKS_FOR_NAME.test(reply.spoken)) this.nameAsks += 1;
      if (ADDRESS_SAID.test(reply.spoken)) this.addressSaid = true;
      if (LOUDER_SAID.test(reply.spoken)) {
        this.louderAsks += 1;
        this.louderAt = Date.now();
      }
      /* Her words asked their name (the phone's greeting "…आपको किस नाम से बुलाऊँ?", or asking again): their answer is
         taken as their name at once, as after the website's intro video (nameAnswer) — before, only the video's
         question counted, and on the phone a bare "विजय" went to the model's check, which sometimes said no */
      // (not her "आपका नाम … ही है न?" — its answer is a yes or a no, not a name)
      if (!this.named && !this.nameConfirmFor && reply.spoken && ASKS_NAME.test(reply.spoken)) this.nameAsked = true;
      // What they said last: an apology ("sorry", "माफ़ कीजिए") is never a warning, nor ends the call (24 Nov 2026)
      const lastHeard = [...this.history].reverse().find((m) => m.role === "user")?.content;
      // (distress or thoughts of self-harm the same: never a warning, never the call ended for it)
      const apologised = typeof lastHeard === "string" && (isApology(lastHeard) || isDistress(lastHeard));
      if (apologised && WARNING_SAID.test(reply.spoken)) logger.info("Ganga pipeline: they apologised: no warning counted");
      // Her own warning for abusive words (the website's call): one more for this chat, as the website filter's are
      if (!fixed && !apologised && this.options.abuseIp && WARNING_SAID.test(reply.spoken)) void this.countWarning(reply.spoken, String(lastHeard || ""));
      const calls = toolCalls.filter((c) => c.id && c.name);
      // Asking what the call is about: the transfer waits for their answer (12 Dec 2026: it went while they were telling it)
      if (!this.options.website && TOPIC_ASKED.test(reply.spoken) && calls.some((c) => c.name === "transfer_to_team")) {
        logger.info("Ganga pipeline: she asked what the call is about: the transfer waits for their answer");
        calls.splice(0, calls.length, ...calls.filter((c) => c.name !== "transfer_to_team"));
      }
      /* A phone call: her closing line for abusive words ("…यह कॉल यहीं समाप्त की जा रही है…") ends the call even when the
         model didn't ask to (it said the line, then nothing, 21 Nov 2026) */
      /* A phone call: her handover line ("…उपलब्धता देखती हूँ; …इसी बातचीत से जोड़ देती हूँ…") with no transfer_to_team in the
         reply — she said it and waited, and no one was connected (24 Nov 2026): the transfer goes ahead */
      if (
        (!fixed || this.transferAfterLine) &&
        this.options.handoverSaid?.test(reply.spoken) &&
        this.options.tools?.some((t) => t.type === "function" && t.function.name === "transfer_to_team") &&
        !calls.some((c) => c.name === "transfer_to_team")
      ) {
        logger.info("Ganga pipeline: her handover line without the transfer: the call is handed over");
        this.transferAfterLine = false;
        calls.push({ id: `call_${randomUUID().replace(/-/g, "")}`, name: "transfer_to_team", arguments: JSON.stringify({ topic: this.transferTopicNext, stay_on_call: true }) });
        this.transferTopicNext = "";
      }
      // (only for a message abusive itself: her closing line for "ok" or "sorry" — the model's mistake — ends nothing)
      if (
        !fixed &&
        !apologised &&
        this.options.endOnAbuseClosing &&
        CLOSING_SAID.test(reply.spoken) &&
        !calls.some((c) => c.name === "end_conversation") &&
        (await reallyAbusive(String(lastHeard || "")))
      ) {
        logger.info("Ganga pipeline: her closing line for abusive words: the call ends");
        calls.push({ id: `call_${randomUUID().replace(/-/g, "")}`, name: "end_conversation", arguments: "{}" });
      } else if (fixed && this.endAfterLine && !calls.some((c) => c.name === "end_conversation")) {
        this.endAfterLine = false;
        logger.info("Ganga pipeline: her closing line for obscene words: the call ends");
        calls.push({ id: `call_${randomUUID().replace(/-/g, "")}`, name: "end_conversation", arguments: "{}" });
      } else if (
        !this.options.website &&
        !calls.some((c) => c.name === "end_conversation") &&
        /ख्याल\s*रखिएगा[\s\S]*नमो\s*गंगे\s*नमस्कार|take\s+care[\s\S]*namo\s+gange/iu.test(reply.spoken)
      ) {
        // Her closing line (the team's ending) said: the call ends after it, a few seconds later (12 Dec 2026, the team)
        logger.info("Ganga pipeline: her closing line was said: the call ends");
        calls.push({ id: `call_${randomUUID().replace(/-/g, "")}`, name: "end_conversation", arguments: "{}" });
      } else if (!fixed && this.options.endOnAbuseClosing && CLOSING_SAID.test(reply.spoken))
        logger.info("Ganga pipeline: her closing line, but what they said isn't abusive: the call goes on");
      if (kept.length) this.repliesSinceName = name.said() || nameLine ? 0 : this.repliesSinceName + 1;
      /* Off-topic in this call (code, the system, a general question — her Module 31 lines for one —, flirting): counted
         for the chat, with the developers' WhatsApp alert past the number set (chat.offtopic), as in the typed chat. A
         moment later, once this turn is saved in the chat. Not in a 3-way call. */
      if (!fixed && !this.options.onlyWhenNamed && typeof lastHeard === "string" && lastHeard.trim()) {
        const general = Boolean(offTopic || leaked || generalNow || nonsense) || (!ours && saysGeneralLines(reply.spoken));
        const kinds: OffTopicKind[] = [
          ...(offTopic ? [countedAs(offTopic)] : leaked ? [leaked] : general ? (["general"] as const) : []),
          ...(romanceIn(lastHeard, reply.spoken) ? (["romance"] as const) : []),
        ];
        if (kinds.length) {
          this.offTopicTurns += 1;
          this.noteOffTopicLater(kinds, general);
        } else if (generalAsked && !approved && !quickName)
          // The check came too late for her reply: a general question is still counted
          void generalAsked.then((late) => {
            if (!late || this.closed) return;
            this.offTopicTurns += 1;
            this.noteOffTopicLater(["general"], true);
          });
      }
      // Off-topic past the number allowed: her pause line has been said, so the chat is paused and the call ends
      if (step === "pause" && this.options.abuseIp) void this.pauseForOffTopic();
      // The name she was given in this call, in the spelling she uses for it
      for (const c of calls) {
        if (c.name !== "update_visitor") continue;
        try {
          const given = String(JSON.parse(c.arguments || "{}").name || "");
          if (given) {
            this.learnName(given);
            this.givenName = given.trim().replace(/\s+/g, " ");
          }
        } catch {
          // no arguments
        }
      }
      // Her reply as the model will see it later: without her short line ("जी, समझ गई।"), which it didn't write
      const ownKept = kept.filter((_, i) => i !== fillerAt);
      if (ownKept.length || calls.length) {
        this.history.push({
          role: "assistant",
          // (a long answer written in the chat: the model knows what it told them)
          content: [ownKept.join(" ").trim(), shownOnScreen ? `[Written on the visitor's screen: ${shownOnScreen}]` : ""].filter(Boolean).join("\n") || null,
          ...(calls.length ? { tool_calls: calls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: c.arguments || "{}" } })) } : {}),
        });
      }
      // Shown and saved as Hinglish, like the rest of the chat
      if (shown.length) this.emit({ type: "response.output_audio_transcript.done", item_id: reply.itemId, transcript: shown.join(" "), parts });
      if (shown.length && this.options.website) traceStep(this.sessionId, "voice", "reply", shown.join(" ").slice(0, 80));
      this.emit({
        type: "response.done",
        response: { id: reply.id, status: "completed", output: calls.map((c) => ({ type: "function_call", name: c.name, call_id: c.id, arguments: c.arguments })) },
      });
      if (!fixed) noteAiUp();
    } catch (error: any) {
      if (!live()) return;
      logger.error(`Ganga pipeline: reply failed: ${error?.message}`);
      this.reply = null;
      if (reply.spoken) this.history.push({ role: "assistant", content: reply.spoken });
      this.emit({ type: "response.done", response: { id: reply.id, status: "failed", output: [] } });
      // (the AI down altogether — out of credits, the key refused: the admins are told, and the caller is handed over)
      const outage = aiOutage(error);
      if (outage) noteAiDown(outage);
      // Her answer couldn't be written (5 Dec 2026: the internet went, and after "ठीक है, बताती हूँ।" she said nothing):
      // she says so and asks them to say it again, rather than leaving the call silent
      if (!fixed && !this.onHold && !this.closed) {
        if (outage) void this.whenAiDown(englishSentence);
        else void this.respond(englishSentence ? REPLY_FAILED.en : REPLY_FAILED.hi);
      }
    }
  }

  /* ── What the browser sends ── */

  private command(data: RawData) {
    let event: any;
    try {
      event = JSON.parse(String(data));
    } catch {
      return;
    }
    switch (event?.type) {
      case "pipeline.say": {
        // A fixed line (the greeting, a warning): Hinglish from the website is read from Devanagari, like her replies
        const text = String(event.text || "").trim().slice(0, 600);
        // A phone call's greeting: said to its end (see greetingOn)
        if (text && event.greeting && this.options.wholeGreeting) {
          this.greetingOn = true;
          this.greetingHeard = false;
          clearTimeout(this.greetingTimer);
          this.greetingTimer = setTimeout(() => {
            this.greetingOn = false;
          }, GREETING_MAX_MS);
        }
        if (text)
          void forVoice(text).then((spoken) => {
            if (!this.closed) void this.respond(spoken);
          });
        break;
      }
      case "pipeline.said": {
        // Said already, outside the call (the website's intro video): part of the conversation, not said again
        const text = String(event.text || "").trim().slice(0, 600);
        if (text) {
          this.history.push({ role: "assistant", content: text });
          this.lastSaid = text;
          if (ASKS_FOR_NAME.test(text)) this.nameAsks += 1;
          /* It asked their name ("आपको किस नाम से संबोधित करूँ?"): their answer is their name and is saved, even when a
             name is known from before in this browser (someone else at it, or an earlier test). Otherwise she thanked
             them by it and never saved it, and the website's video waited for a name that never came. */
          if (ASKS_NAME.test(text)) {
            this.named = false;
            this.nameAsked = true;
            this.nameForms = [];
            this.givenName = "";
            this.repliesSinceName = NAME_GAP;
          }
        }
        break;
      }
      // What the website did with her voice when they talked over her (barge-in), and how loud the mic got while she
      // talked against the bar a voice had to pass: only logged, to see why someone could or couldn't stop her
      case "pipeline.held": {
        const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : "?");
        logger.info(
          event.resumed
            ? "Ganga pipeline: the website let her voice go on (no turn came of what was said over her)"
            : `Ganga pipeline: the website held her voice: the visitor's voice came over hers (mic ${n(event.loudest)}, bar ${n(event.bar)}, echo share ${n(event.coupling)})`
        );
        break;
      }
      case "pipeline.levels": {
        const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : "?");
        logger.info(`Ganga pipeline: while she talked the mic reached ${n(event.loudest)} (a voice had to pass ${n(event.bar)}; echo share ${n(event.coupling)})`);
        break;
      }
      case "pipeline.intro": {
        // The website's intro video started or stopped talking (see introPlaying)
        this.introPlaying = Boolean(event.playing);
        if (!this.introPlaying && this.answerAfterIntro && !this.closed) {
          this.answerAfterIntro = false;
          void this.respond();
        }
        break;
      }
      case "pipeline.hold":
        this.onHold = Boolean(event.on);
        if (this.onHold) {
          logger.info("Ganga pipeline: on hold: she stops, and says nothing until it is off");
          this.cancelReply();
        }
        break;
      case "pipeline.resume":
        // The visitor took the call off hold, or came back to the chat (closed and opened again, `reopened`): she
        // carries on where they were, without greeting again (the conversation so far is in her rules: EARLIER IN THIS CHAT)
        this.onHold = false;
        if (!this.closed) void this.respond(undefined, !this.named && !this.nameDropped ? BACK_WITHOUT_NAME : event.reopened ? BACK_IN_CHAT : BACK_FROM_HOLD);
        break;
      case "pipeline.prompt": {
        // Something just happened on the line (a phone conference: the team member joined, or couldn't be reached):
        // she answers it at once, as told
        const told = String(event.text || "").trim().slice(0, 1500);
        // (her offer of a call back on hold: their answer, said without her name, is hers for a while)
        if (event.offer === "callback") {
          this.callbackOfferUntil = Date.now() + CALLBACK_ANSWER_MS;
          this.followUpUntil = this.callbackOfferUntil;
        }
        if (told && !this.closed) void this.respond(undefined, told);
        break;
      }
      case "pipeline.waiting":
        // A 3-way call: the caller is on hold while the senior is rung (on), or that is over (off)
        this.waitingForSenior = Boolean(event.on);
        break;
      case "pipeline.listen": {
        // A phone conference: she only answers when called by name (on), or talks with them again (off)
        const pattern = event.whenNamed ? String(event.whenNamed) : "";
        this.options.onlyWhenNamed = pattern ? new RegExp(pattern, "iu") : undefined;
        this.followUpUntil = 0;
        break;
      }
      case "pipeline.playback":
        this.playing = Boolean(event.playing);
        // The greeting has played to its end (all of it made, and its sound over): she listens from now on
        if (this.greetingOn) {
          if (this.playing) this.greetingHeard = true;
          else if (this.greetingHeard && !this.reply) {
            this.greetingOn = false;
            clearTimeout(this.greetingTimer);
            this.heardUntil = Math.max(this.heardUntil, this.streamSeconds);
            logger.info("Ganga pipeline: the greeting was said to its end: she listens now");
          }
        }
        break;
      case "conversation.item.create": {
        const item = event.item;
        if (item?.type === "function_call_output" && item.call_id) {
          const output = String(item.output ?? "").slice(0, 8000);
          this.history.push({ role: "tool", tool_call_id: String(item.call_id), content: output });
          if (/"call_now_off":\s*true/.test(output)) this.callNowOff = true;
          // update_visitor saved their name: no more reminders to ask for it
          const savedName = /"saved":\[[^\]]*"name"/.test(output);
          if (savedName) {
            this.named = true;
            this.nameAsked = false;
          }
          // She has already answered their name: no second reply (if it wasn't a name after all, she asks again)
          if (this.answered.delete(String(item.call_id)) && savedName) this.replyGiven = true;
        } else if (item?.type === "message" && item.role === "user") {
          // Typed during the call
          const text = (Array.isArray(item.content) ? item.content : [])
            .map((part: { text?: unknown }) => String(part?.text || ""))
            .join(" ")
            .trim()
            .slice(0, 2000);
          if (text) this.history.push({ role: "user", content: text });
        }
        break;
      }
      case "response.create":
        if (this.replyGiven && this.history[this.history.length - 1]?.role === "tool") {
          this.replyGiven = false;
          break;
        }
        this.replyGiven = false;
        // Something typed cuts Ganga off; tool results don't (she may still be saying "जी, एक सेकंड")
        if (this.history[this.history.length - 1]?.role === "user" && this.talking()) this.interrupt();
        void this.respond();
        break;
      case "response.cancel":
        this.cancelReply();
        break;
      case "conversation.item.delete": {
        // A noise the website didn't believe was speech
        const id = String(event.item_id);
        // Joined to their previous words: only this part is taken out again
        const joined = this.joined.get(id);
        if (joined) {
          this.joined.delete(id);
          const content = String(joined.message.content);
          // What came before it, and anything joined after it, stay
          joined.message.content = content.slice(0, joined.at) + content.slice(joined.at + 1 + joined.part.length);
          this.joined.forEach((other) => {
            if (other.message === joined.message && other.at > joined.at) other.at -= joined.part.length + 1;
          });
          break;
        }
        const message = this.userItems.get(id);
        if (message) {
          this.userItems.delete(id);
          this.history = this.history.filter((m) => m !== message);
          if (this.lastTurn?.message === message) this.lastTurn = null;
        }
        break;
      }
      default:
        break;
    }
  }

  private shutDown() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.keepAlive);
    clearTimeout(this.turnTimer);
    clearTimeout(this.quietTimer);
    clearTimeout(this.namedTimer);
    this.reply?.abort.abort();
    this.reply = null;
    const stt = this.stt;
    this.stt = null;
    if (stt) {
      try {
        if (stt.readyState === WebSocket.OPEN) stt.send(JSON.stringify({ type: "CloseStream" }));
        stt.close();
      } catch {
        // already closed
      }
    }
    releasePipelineCall(this.sessionId, this.close);
    // What was said goes into the case notes even when the call was cut (no End call), for the next call or chat
    void updateMemory(this.sessionId);
  }
}

export type PipelineOptions = {
  tools?: ChatCompletionTool[];
  turnEndMs?: number;
  /** Deepgram's own words are taken (no second writing-down by Sarvam) when it was at least this sure of them (0–1) */
  trustDeepgram?: number;
  /** Deepgram's pause before it says they have finished (at most the admin's setting), and the quiet end (QUIET_END_MS) */
  endpointingMs?: number;
  quietEndMs?: number;
  /** How long Sarvam may take to write down their words before Deepgram's are taken (SARVAM_STT_TIMEOUT_MS) */
  sarvamTimeoutMs?: number;
  /** Her replies at OpenAI's priority processing (sooner, about twice the price): phone calls (see withPriority) */
  priority?: boolean;
  /** The greeting (pipeline.say with greeting: true) is said to its end: words over it are let go of (phone calls) */
  wholeGreeting?: boolean;
  /** The website's call: the visitor's address, so her warnings for abusive words are counted for it (chat.abuse) */
  abuseIp?: string;
  /** The website's call (not AI Calling's phone lines): "call me now" can be offered in it */
  website?: boolean;
  /** …and a senior can be reached by phone now: in each reply, the call now instead of a call back (callNowNote) */
  callNow?: boolean;
  /** A phone call: her closing line for abusive words (after three warnings) ends the call */
  endOnAbuseClosing?: boolean;
  /** A phone call: her handover line ("…इसी बातचीत से जोड़ देती हूँ…") hands the call over even without transfer_to_team */
  handoverSaid?: RegExp;
  /** …and the line itself, said when they ask for a person or say yes to her offer of one */
  handoverLine?: string;
  /** A phone call: sound quieter than this share of the caller's usual voice level is background (a TV, people nearby) */
  backgroundBelow?: number;
  /** OpenAI's prompt_cache_key for her replies: one for all phone calls, so the shared start of her prompt (~28k tokens)
      is found cached far more often (without it, 1 reply in 3 was cached in a test, 21 Nov 2026: ~2 s instead of ~1.2) */
  cacheKey?: string;
  /** A word or two heard less surely than this (0–1) is a noise, not speech: no interruption, no answer */
  minConfidence?: number;
  /** Deepgram tells the voices apart: when several people talk at once she asks one to speak */
  diarize?: boolean;
  /** A conference with the team: she listens, and answers only when what was said matches (her name) */
  onlyWhenNamed?: RegExp;
  /** Asked once, right after their name, instead of "how can I help" (a phone call's recording permission) */
  afterName?: { hi: string; en: string };
};

/** Starts Ganga's call on a socket that has already been claimed (AI Calling's phone lines), with options of its own */
export const startPipelineCall = (socket: CallSocket, sessionId: string, instructions: string, name: string, close: () => void, options: PipelineOptions = {}) => {
  new PipelineCall(socket, sessionId, instructions, name, close, options);
};

/* Other WebSocket paths on this server (AI Calling's phone audio): left to their own upgrade handler */
const otherPaths = new Set<string>();
export const allowUpgradePaths = (paths: string[]) => paths.forEach((path) => otherPaths.add(path));

const refuse = (socket: Duplex, status: 401 | 403) => {
  socket.write(`HTTP/1.1 ${status} ${status === 401 ? "Unauthorized" : "Forbidden"}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
};

/** Accepts the call WebSockets (/api/chat/call/ws?token=…) on the HTTP server */
export const attachCallSocket = (server: Server) => {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const origins = env.ALLOWED_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean);
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url || "/", "http://localhost");
    if (!PATHS.has(url.pathname)) {
      if (!otherPaths.has(url.pathname)) socket.destroy();
      return;
    }
    // Only the website's own origins, as for the rest of /api/chat
    const origin = req.headers.origin;
    if (origin && origins.length && !origins.includes(origin)) return refuse(socket, 403);
    let ws: WebSocket | null = null;
    const close = () => ws?.close(1000, "Call ended");
    const claimed = claimPipelineCall(url.searchParams.get("token") || "", close);
    if (!claimed) return refuse(socket, 401);
    wss.handleUpgrade(req, socket, head, (opened) => {
      ws = opened;
      new PipelineCall(opened, claimed.sessionId, claimed.instructions, claimed.name, close, { abuseIp: claimed.ip, website: true, callNow: claimed.callNow, diarize: separateVoicesOn() });
    });
  });
};

/** For tests: the name taken from an answer to "आपको किस नाम से संबोधित करूँ?" ("" for none) */
export const nameFromAnswer = (words: string) => {
  const name = nameSaid(words) || nameAlone(words);
  return name && !notAName(name) ? name : "";
};
