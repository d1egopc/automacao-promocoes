"use strict";
const PRIVATE_CARDS = new Set(["attendance","faq","flows","quickReplies"]);
const profileSession = (p,card) => String(PRIVATE_CARDS.has(card) ? p?.attendanceSessionId || p?.sessionId || "" : p?.sessionId || "");
module.exports={profileSession,PRIVATE_CARDS};
