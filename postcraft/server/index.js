require("dotenv").config();
const express = require("express");
const cors = require("cors");
const { v4: uuidv4 } = require("uuid");
const cron = require("node-cron");
const fs = require("fs");
const DB_FILE = "./db.json";

const instagram = require("./platforms/instagram");
const linkedin = require("./platforms/linkedin");
const twitter = require("./platforms/twitter");

const app = express();
app.use(cors());
app.use(express.json());

/* ================================
   DB HELPERS
================================ */

function loadDB() {
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify({ scheduled: [] }));
  }
  return JSON.parse(fs.readFileSync(DB_FILE));
}

function saveDB(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

/* ================================
   PUBLISH NOW
================================ */

app.post("/publish", async (req, res) => {
  try {
    const { platforms, imageUrl, mediaUrl, captions } = req.body;

    const url = mediaUrl || imageUrl;

    if (!url) {
      return res.status(400).json({ error: "No media URL provided" });
    }

    console.log("Media URL received:", url);

    let results = {};

    for (let p of platforms) {
      if (p === "instagram") {
        const r = await instagram.publish(url, captions.instagram);
        results.instagram = r;
      }
      if (p === "linkedin") {
        const r = await linkedin.publish(url, captions.linkedin);
        results.linkedin = r;
      }
      if (p === "twitter") {
        const r = await twitter.publish(url, captions.twitter);
        results.twitter = r;
      }
    }

    res.json({ success: true, results });

  } catch (err) {
    console.error("Publish failed:", err.response?.data || err.message);
    res.status(500).json({ error: err.response?.data || err.message });
  }
});

/* ================================
   SCHEDULE POST
================================ */

app.post("/schedule", async (req, res) => {
  const { runAt, data } = req.body;

  const db = loadDB();
  db.scheduled.push({
    id: uuidv4(),
    runAt,
    data
  });

  saveDB(db);
  res.json({ scheduled: true });
});

/* ================================
   CRON — FIRE SCHEDULED POSTS
   Fix: use post.data instead of req.body
================================ */

cron.schedule("* * * * *", async () => {
  const now = Date.now();
  const db = loadDB();

  for (let post of db.scheduled) {
    if (now >= post.runAt) {
      const { platforms, imageUrl, mediaUrl, captions } = post.data;
      const url = mediaUrl || imageUrl;

      try {
        for (let p of platforms) {
          if (p === "instagram")
            await instagram.publish(url, captions.instagram);

          if (p === "linkedin")
            await linkedin.publish(url, captions.linkedin);

          if (p === "twitter")
            await twitter.publish(url, captions.twitter);
        }

        console.log(`Scheduled post ${post.id} published successfully.`);
      } catch (err) {
        console.error(`Scheduled post ${post.id} failed:`, err.message);
      }

      db.scheduled = db.scheduled.filter(p => p.id !== post.id);
      saveDB(db);
    }
  }
});

/* ================================
   CRON — REFRESH INSTAGRAM TOKEN
================================ */

cron.schedule("0 3 * * *", async () => {
  console.log("Checking Instagram token...");
  try {
    await instagram.refreshLongLivedToken();
    console.log("Instagram token refreshed automatically");
  } catch (err) {
    console.error("Token refresh failed:", err.message);
  }
});

/* ================================
   INIT
================================ */

instagram.loadStoredToken();

app.listen(process.env.PORT, () =>
  console.log("Server running on port " + process.env.PORT)
);
