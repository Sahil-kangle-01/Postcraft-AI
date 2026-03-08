const axios = require("axios");
const fs = require("fs");
require("dotenv").config();

const DB_FILE = "./db.json";
const GRAPH_URL = "https://graph.facebook.com/v19.0";

let PAGE_ACCESS_TOKEN = null;
let TOKEN_EXPIRY = 0;


/* ================================
   DATABASE FUNCTIONS
================================ */

function loadDB() {
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify({
      scheduled: [],
      instagram: { token: null, expiry: 0 }
    }));
  }
  return JSON.parse(fs.readFileSync(DB_FILE));
}

function saveDB(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}


/* ================================
   LOAD STORED TOKEN
================================ */

function loadStoredToken() {
  const db = loadDB();
  if (db.instagram && db.instagram.token) {
    PAGE_ACCESS_TOKEN = db.instagram.token;
    TOKEN_EXPIRY = db.instagram.expiry;
    console.log("Loaded Instagram token from DB");
  }
}


/* ================================
   SAVE TOKEN
================================ */

function saveToken(token, expiry) {
  const db = loadDB();
  db.instagram = { token, expiry };
  saveDB(db);
}


/* ================================
   REFRESH TOKEN
================================ */

async function refreshLongLivedToken() {
  const response = await axios.get(`${GRAPH_URL}/oauth/access_token`, {
    params: {
      grant_type: "fb_exchange_token",
      client_id: process.env.META_APP_ID,
      client_secret: process.env.META_APP_SECRET,
      fb_exchange_token: process.env.INSTAGRAM_USER_TOKEN
    }
  });

  const token = response.data.access_token;
  const expiry = Date.now() + (response.data.expires_in * 1000);

  PAGE_ACCESS_TOKEN = token;
  TOKEN_EXPIRY = expiry;
  saveToken(token, expiry);

  console.log("Instagram token refreshed and saved");
  return token;
}


/* ================================
   GET TOKEN
================================ */

async function getPageAccessToken() {
  const FIVE_DAYS = 5 * 24 * 60 * 60 * 1000;
  if (PAGE_ACCESS_TOKEN && Date.now() < TOKEN_EXPIRY - FIVE_DAYS) {
    return PAGE_ACCESS_TOKEN;
  }
  return await refreshLongLivedToken();
}


/* ================================
   POLL CONTAINER STATUS
   Instagram needs time to process video before we can publish.
   We poll GET /{container-id}?fields=status_code every 5s.
   Statuses: IN_PROGRESS -> FINISHED (ready) or ERROR (failed)
================================ */

async function pollContainerStatus(containerId, token, maxWaitMs = 300000) {
  const interval = 5000;
  const start = Date.now();

  while (Date.now() - start < maxWaitMs) {
    await new Promise(r => setTimeout(r, interval));

    const res = await axios.get(`${GRAPH_URL}/${containerId}`, {
      params: { fields: "status_code", access_token: token }
    });

    const status = res.data.status_code;
    console.log(`Container ${containerId} status: ${status}`);

    if (status === "FINISHED") return true;
    if (status === "ERROR") throw new Error("Instagram container processing failed");
  }

  throw new Error("Timed out waiting for Instagram video container (5 min)");
}


/* ================================
   PUBLISH POST
   - Images: standard 2-step (create container -> publish)
   - Videos/Reels: 3-step (create REELS container -> poll until FINISHED -> publish)
================================ */

async function publish(mediaUrl, caption) {
  const token = await getPageAccessToken();
  const accountId = process.env.INSTAGRAM_ACCOUNT_ID;

  if (!mediaUrl) throw new Error("Media URL is missing");

  console.log("Publishing media:", mediaUrl);

  const isVideo = mediaUrl.toLowerCase().includes(".mp4") ||
                  mediaUrl.toLowerCase().includes(".mov");

  let containerPayload;

  if (isVideo) {
    // Reels require media_type=REELS
    containerPayload = {
      media_type: "REELS",
      video_url: mediaUrl,
      caption,
      share_to_feed: true,
      access_token: token
    };
  } else {
    containerPayload = {
      image_url: mediaUrl,
      caption,
      access_token: token
    };
  }

  console.log("Creating media container...");
  const containerRes = await axios.post(
    `${GRAPH_URL}/${accountId}/media`,
    containerPayload
  );

  const containerId = containerRes.data.id;
  console.log("Container created:", containerId);

  // For videos, poll until Instagram finishes processing
  if (isVideo) {
    console.log("Waiting for video container to be ready...");
    await pollContainerStatus(containerId, token);
    console.log("Video container ready. Publishing...");
  }

  // Publish the container
  const publishRes = await axios.post(
    `${GRAPH_URL}/${accountId}/media_publish`,
    {
      creation_id: containerId,
      access_token: token
    }
  );

  console.log("Published successfully:", publishRes.data.id);
  return { id: publishRes.data.id };
}


/* ================================
   EXPORTS
================================ */

exports.publish = publish;
exports.refreshLongLivedToken = refreshLongLivedToken;
exports.loadStoredToken = loadStoredToken;
