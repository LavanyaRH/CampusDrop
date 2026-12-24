const express = require("express");
const mysql = require("mysql2/promise");
const { execFile } = require("child_process");
const path = require("path");
const fs = require("fs");

// Lightweight .env support for local development; Render variables take priority.
const localEnvPath = path.join(__dirname, ".env");
if (fs.existsSync(localEnvPath)) {
  for (const line of fs.readFileSync(localEnvPath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^([\"\'])(.*)\1$/, "$2");
    }
  }
}

const app = express();
app.use(express.json());

// TiDB Cloud is MySQL-compatible. Configure these values in Render's
// Environment tab (and in a local .env file when testing locally).
const requiredDbEnv = ["TIDB_HOST", "TIDB_USER", "TIDB_PASSWORD", "TIDB_DATABASE"];
const missingDbEnv = requiredDbEnv.filter((key) => !process.env[key]);
if (missingDbEnv.length) {
  console.error(`Missing database environment variables: ${missingDbEnv.join(", ")}`);
  process.exit(1);
}

const db = mysql.createPool({
  host: process.env.TIDB_HOST,
  port: Number(process.env.TIDB_PORT || 4000),
  user: process.env.TIDB_USER,
  password: process.env.TIDB_PASSWORD,
  database: process.env.TIDB_DATABASE,
  ssl: { minVersion: "TLSv1.2" },
  waitForConnections: true,
  connectionLimit: Number(process.env.DB_CONNECTION_LIMIT || 10),
  queueLimit: 0,
  connectTimeout: 20000,
});

const exeName = process.platform === "win32" ? "campusdrop.exe" : "campusdrop";
const exePath = path.join(__dirname, exeName);

function edgeKey(a, b) {
  return `${Math.min(a, b)}-${Math.max(a, b)}`;
}

// 3 switchable city presets
const PRESETS = {
  novacity: {
    id: "novacity",
    label: "NovaCity (8 places)",
    showRiver: true,
    rushEdges: ["1-5", "3-5", "4-5"],
    // Monsoon closes center/east river bridges so cross-river traffic detours over Gate-Bakery (2x)
    monsoonClosed: ["0-5", "4-5", "5-6", "6-7"],
    monsoonSlow: ["0-1"],
    places: [
      [0, "Gate", "hub", 100, 355],
      [1, "Bakery", "food", 150, 195],
      [2, "Mall", "shop", 295, 95],
      [3, "Park", "park", 465, 115],
      [4, "Station", "transit", 345, 375],
      [5, "Library", "study", 415, 240],
      [6, "Hospital", "care", 615, 345],
      [7, "Tower", "sky", 700, 155],
    ],
    roads: [
      [0, 1, 4],
      [0, 4, 10],
      [0, 5, 11],
      [1, 2, 4],
      [1, 5, 3],
      [2, 3, 5],
      [2, 5, 6],
      [3, 5, 3],
      [3, 7, 4],
      [4, 5, 2],
      [4, 6, 5],
      [5, 6, 4],
      [5, 7, 12],
      [6, 7, 5],
    ],
  },
  campus: {
    id: "campus",
    label: "Mini Campus (4 places)",
    showRiver: false,
    rushEdges: ["1-2"],
    monsoonClosed: [],
    monsoonSlow: [],
    places: [
      [0, "Gate", "hub", 155, 315],
      [1, "Hostel", "home", 310, 140],
      [2, "Canteen", "food", 515, 195],
      [3, "Lab", "study", 650, 340],
    ],
    roads: [
      [0, 1, 5],
      [1, 2, 3],
      [0, 2, 12],
      [2, 3, 4],
    ],
  },
  islands: {
    id: "islands",
    label: "Island Split (Unreachable Demo)",
    showRiver: true,
    rushEdges: [],
    monsoonClosed: [],
    monsoonSlow: [],
    places: [
      [0, "WestHub", "hub", 125, 285],
      [1, "Market", "shop", 220, 130],
      [2, "Cafe", "food", 300, 355],
      [3, "EastHub", "transit", 535, 145],
      [4, "School", "study", 685, 165],
      [5, "Clinic", "care", 615, 350],
    ],
    roads: [
      [0, 1, 4],
      [1, 2, 3],
      [0, 2, 9],
      [3, 4, 5],
      [4, 5, 4],
      [3, 5, 11],
    ],
  },
};

let currentPresetId = "novacity";

function detectPresetId(places) {
  if (places.length === 4 && places[0]?.name === "Gate" && places[1]?.name === "Hostel") {
    return "campus";
  }
  if (places.length === 6 && places[0]?.name === "WestHub") {
    return "islands";
  }
  return "novacity";
}

// Create/migrate the tables safely. This deliberately does not DROP tables,
// so deploying an update will not erase existing places, roads, or history.
async function ensureSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS places (
      id INT PRIMARY KEY,
      name VARCHAR(50) NOT NULL UNIQUE,
      zone VARCHAR(30) NOT NULL DEFAULT 'other',
      x INT NOT NULL DEFAULT 0,
      y INT NOT NULL DEFAULT 0
    )
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS roads (
      id INT AUTO_INCREMENT PRIMARY KEY,
      from_id INT NOT NULL,
      to_id INT NOT NULL,
      distance INT NOT NULL,
      blocked TINYINT(1) NOT NULL DEFAULT 0,
      UNIQUE KEY unique_road (from_id, to_id),
      CONSTRAINT fk_roads_from_place FOREIGN KEY (from_id) REFERENCES places(id),
      CONSTRAINT fk_roads_to_place FOREIGN KEY (to_id) REFERENCES places(id)
    )
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS deliveries (
      id INT AUTO_INCREMENT PRIMARY KEY,
      start_place VARCHAR(50) NOT NULL,
      pickup_place VARCHAR(50) DEFAULT NULL,
      end_place VARCHAR(50) NOT NULL,
      path_text VARCHAR(255) NOT NULL,
      distance INT NOT NULL,
      rush_hour TINYINT(1) NOT NULL DEFAULT 0,
      monsoon TINYINT(1) NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Migrate older versions of the tables without dropping their data.
  const migrations = [
    ["places", "zone", "ALTER TABLE places ADD COLUMN zone VARCHAR(30) NOT NULL DEFAULT 'other'"],
    ["places", "x", "ALTER TABLE places ADD COLUMN x INT NOT NULL DEFAULT 0"],
    ["places", "y", "ALTER TABLE places ADD COLUMN y INT NOT NULL DEFAULT 0"],
    ["roads", "blocked", "ALTER TABLE roads ADD COLUMN blocked TINYINT(1) NOT NULL DEFAULT 0"],
    ["deliveries", "pickup_place", "ALTER TABLE deliveries ADD COLUMN pickup_place VARCHAR(50) DEFAULT NULL"],
    ["deliveries", "rush_hour", "ALTER TABLE deliveries ADD COLUMN rush_hour TINYINT(1) NOT NULL DEFAULT 0"],
    ["deliveries", "monsoon", "ALTER TABLE deliveries ADD COLUMN monsoon TINYINT(1) NOT NULL DEFAULT 0"],
  ];
  for (const [table, column, sql] of migrations) {
    const [columns] = await db.query(`SHOW COLUMNS FROM ${table} LIKE ?`, [column]);
    if (columns.length === 0) await db.query(sql);
  }

  const [[placeCount]] = await db.query("SELECT COUNT(*) AS total FROM places");
  if (Number(placeCount.total) === 0) {
    console.log("No places found; loading the default NovaCity map.");
    await applyPresetToDb("novacity");
  }
}

function runCpp(inputText) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      exePath,
      [],
      { cwd: __dirname, timeout: 10000 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(stderr || err.message));
        resolve({ stdout, stderr });
      }
    );
    child.stdin.on("error", () => {});
    child.stdin.write(inputText);
    child.stdin.end();
  });
}

function parseStats(rawLines) {
  const statsLine = rawLines.find((l) => l.startsWith("STATS "));
  const stats = {};
  if (statsLine) {
    statsLine
      .replace(/^STATS\s+/, "")
      .split(/\s+/)
      .forEach((pair) => {
        const [k, v] = pair.split("=");
        if (k && v !== undefined) stats[k] = Number(v);
      });
  }
  return stats;
}

function csvCell(val) {
  const s = val === null || val === undefined ? "" : String(val);
  const safe = /^[=+\-@]/.test(s) ? "'" + s : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

async function applyPresetToDb(presetId) {
  const preset = PRESETS[presetId];
  if (!preset) throw new Error("Unknown preset.");
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query("DELETE FROM roads");
    await conn.query("DELETE FROM places");
    for (const row of preset.places) {
      await conn.query(
        "INSERT INTO places (id, name, zone, x, y) VALUES (?, ?, ?, ?, ?)",
        row
      );
    }
    for (const [fromId, toId, dist] of preset.roads) {
      await conn.query(
        "INSERT INTO roads (from_id, to_id, distance, blocked) VALUES (?, ?, ?, 0)",
        [fromId, toId, dist]
      );
    }
    await conn.commit();
    currentPresetId = presetId;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

// Load places, roads, and active preset rules from MySQL
app.get("/places", async (req, res) => {
  try {
    const [places] = await db.query(
      "SELECT id, name, zone, x, y FROM places ORDER BY id"
    );
    const [roads] = await db.query(
      `SELECT r.id, r.from_id, p1.name AS from_name, r.to_id, p2.name AS to_name, r.distance, r.blocked
       FROM roads r
       JOIN places p1 ON r.from_id = p1.id
       JOIN places p2 ON r.to_id = p2.id
       ORDER BY r.from_id, r.to_id`
    );
    currentPresetId = detectPresetId(places);
    const cfg = PRESETS[currentPresetId] || PRESETS.novacity;
    res.json({
      places,
      roads,
      preset: currentPresetId,
      showRiver: cfg.showRiver,
      rushEdges: cfg.rushEdges,
      monsoonClosed: cfg.monsoonClosed,
      monsoonSlow: cfg.monsoonSlow,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Switch between NovaCity, Mini Campus, and Island Split
app.post("/preset", async (req, res) => {
  try {
    const presetId = String(req.body.preset || "");
    if (!PRESETS[presetId]) {
      return res.status(400).json({ error: "Invalid city preset." });
    }
    await applyPresetToDb(presetId);
    res.json({ ok: true, preset: presetId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Reset the current preset back to default roads (all unblocked)
app.post("/reset-map", async (req, res) => {
  try {
    const target = PRESETS[req.body?.preset] ? req.body.preset : currentPresetId;
    await applyPresetToDb(target);
    res.json({ ok: true, preset: target });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Add or update a road (automatically unblocks it)
app.post("/add-road", async (req, res) => {
  try {
    const { from_id: rawFrom, to_id: rawTo, distance: rawDist } = req.body;
    if (
      rawFrom === "" || rawFrom === null || rawFrom === undefined ||
      rawTo === "" || rawTo === null || rawTo === undefined ||
      rawDist === "" || rawDist === null || rawDist === undefined
    ) {
      return res.status(400).json({ error: "Choose two places and enter a distance." });
    }

    const fromId = Number(rawFrom);
    const toId = Number(rawTo);
    const distance = Number(rawDist);

    if (
      !Number.isInteger(fromId) ||
      !Number.isInteger(toId) ||
      !Number.isInteger(distance) ||
      fromId === toId ||
      distance < 0
    ) {
      return res.status(400).json({
        error: "Choose two different places and a valid non-negative distance.",
      });
    }

    const a = Math.min(fromId, toId);
    const b = Math.max(fromId, toId);
    await db.query(
      `INSERT INTO roads (from_id, to_id, distance, blocked)
       VALUES (?, ?, ?, 0)
       ON DUPLICATE KEY UPDATE distance = VALUES(distance), blocked = 0`,
      [a, b, distance]
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Toggle road blocked/open (used by both Block Mode on map and table button)
app.post("/toggle-road/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ error: "Invalid road id." });
    }
    const [rows] = await db.query("SELECT blocked FROM roads WHERE id = ?", [id]);
    if (!rows.length) {
      return res.status(404).json({ error: "Road not found." });
    }
    const nextBlocked = rows[0].blocked ? 0 : 1;
    await db.query("UPDATE roads SET blocked = ? WHERE id = ?", [nextBlocked, id]);
    res.json({ ok: true, blocked: nextBlocked });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Remove a road completely
app.delete("/delete-road/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ error: "Invalid road id." });
    }
    await db.query("DELETE FROM roads WHERE id = ?", [id]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// SQL Delivery History + GROUP BY / AVG insights
app.get("/deliveries", async (req, res) => {
  try {
    const [deliveries] = await db.query(
      `SELECT id, start_place, pickup_place, end_place, path_text, distance, rush_hour, monsoon, created_at
       FROM deliveries
       ORDER BY id DESC
       LIMIT 25`
    );
    const [[summary]] = await db.query(
      `SELECT
         COUNT(*) AS totalDeliveries,
         COALESCE(SUM(distance), 0) AS totalKm,
         COALESCE(AVG(distance), 0) AS avgKm,
         COALESCE(SUM(CASE WHEN rush_hour = 1 OR monsoon = 1 THEN 1 ELSE 0 END), 0) AS weatherTrips
       FROM deliveries`
    );
    const [topDest] = await db.query(
      `SELECT end_place, COUNT(*) AS cnt
       FROM deliveries
       GROUP BY end_place
       ORDER BY cnt DESC, end_place ASC
       LIMIT 1`
    );
    res.json({
      deliveries,
      stats: {
        totalDeliveries: Number(summary.totalDeliveries),
        totalKm: Number(summary.totalKm),
        avgKm: Number(summary.avgKm),
        weatherTrips: Number(summary.weatherTrips),
        popularDestination: topDest.length ? `${topDest[0].end_place} (${topDest[0].cnt})` : "—",
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Export MySQL delivery history as CSV
app.get("/deliveries.csv", async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT id, start_place, pickup_place, end_place, path_text, distance, rush_hour, monsoon, created_at
       FROM deliveries
       ORDER BY id DESC`
    );
    const header = ["ID", "Start", "Pickup", "Destination", "Path", "Distance_km", "Rush_Hour", "Monsoon", "Timestamp"];
    const lines = [header.join(",")];
    rows.forEach((r) => {
      lines.push(
        [
          r.id,
          r.start_place,
          r.pickup_place || "None",
          r.end_place,
          r.path_text,
          r.distance,
          r.rush_hour ? "Yes" : "No",
          r.monsoon ? "Yes" : "No",
          new Date(r.created_at).toISOString(),
        ]
          .map(csvCell)
          .join(",")
      );
    });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="campusdrop-deliveries.csv"');
    res.send(lines.join("\r\n"));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/deliveries", async (req, res) => {
  try {
    await db.query("TRUNCATE TABLE deliveries");
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Real C++ complexity sweep for n = 3, 4, 6, 8, 10 (calls compiled binary directly)
app.get("/complexity-sweep", async (req, res) => {
  try {
    const sizes = [3, 4, 6, 8, 10];
    const points = [];
    for (const n of sizes) {
      const names = Array.from({ length: n }, (_, i) => `P${i}`);
      const roads = [];
      for (let i = 0; i < n; i++) {
        roads.push([i, (i + 1) % n, (i % 3) + 2]);
      }
      if (n >= 4) {
        for (let i = 0; i < n - 2; i += 2) {
          roads.push([i, i + 2, (i % 4) + 4]);
        }
      }

      const lines = [String(n), ...names, String(roads.length)];
      roads.forEach(([u, v, w]) => lines.push(`${u} ${v} ${w}`));
      lines.push("P0", "NONE", `P${n - 1}`);
      const inputText = lines.join("\n") + "\n";

      const { stdout } = await runCpp(inputText);
      const rawLines = stdout.split(/\r?\n/).map((l) => l.trim());
      const st = parseStats(rawLines);
      points.push({
        n,
        fw_checks: st.fw_checks ?? 0,
        fw_updates: st.fw_updates ?? 0,
        sort_comparisons: st.sort_comparisons ?? 0,
        search_steps: st.search_steps ?? 0,
        time_ns: st.time_ns ?? 0,
      });
    }
    res.json({ points });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Run campusdrop.cpp and return route, sorting, matrices & raw stdin/stdout proof
app.post("/route", async (req, res) => {
  try {
    const { start, end } = req.body;
    const rawPickup = req.body.pickup;
    const pickup = rawPickup && rawPickup !== "NONE" ? String(rawPickup).trim() : "NONE";
    const rushHour = req.body.rushHour === true;
    const monsoon = req.body.monsoon === true;
    const saveHistory = req.body.saveHistory === true;

    if (!start || !end) {
      return res.status(400).json({ error: "Select both start and destination." });
    }

    const [places] = await db.query("SELECT id, name FROM places ORDER BY id");
    const [roads] = await db.query("SELECT from_id, to_id, distance, blocked FROM roads");

    const cfg = PRESETS[detectPresetId(places)] || PRESETS.novacity;
    const rushSet = new Set(cfg.rushEdges);
    const monsoonClosedSet = new Set(cfg.monsoonClosed);
    const monsoonSlowSet = new Set(cfg.monsoonSlow);

    const idToIndex = new Map();
    const indexToName = [];
    places.forEach((p, idx) => {
      idToIndex.set(p.id, idx);
      indexToName.push(p.name);
    });

    const effectiveRoads = [];
    roads.forEach((r) => {
      const key = edgeKey(r.from_id, r.to_id);
      if (r.blocked) return;
      if (monsoon && monsoonClosedSet.has(key)) return;
      let mult = 1;
      if (rushHour && rushSet.has(key)) mult *= 2;
      if (monsoon && monsoonSlowSet.has(key)) mult *= 2;
      effectiveRoads.push({
        from_id: r.from_id,
        to_id: r.to_id,
        u: idToIndex.get(r.from_id),
        v: idToIndex.get(r.to_id),
        distance: r.distance * mult,
      });
    });

    const lines = [String(places.length)];
    places.forEach((p) => lines.push(p.name));
    lines.push(String(effectiveRoads.length));
    effectiveRoads.forEach((r) => lines.push(`${r.u} ${r.v} ${r.distance}`));
    lines.push(String(start), pickup, String(end));
    const inputText = lines.join("\n") + "\n";

    const { stdout } = await runCpp(inputText);
    const rawLines = stdout.split(/\r?\n/).map((l) => l.trim());
    const distLine = rawLines.find((l) => l.startsWith("Shortest distance"));
    const pathLine = rawLines.find((l) => l.startsWith("Path:"));
    const pickupLine = rawLines.find((l) => l.startsWith("PICKUP_INDEX "));
    const stats = parseStats(rawLines);
    const noRoute = rawLines.some((l) => l.startsWith("No route"));
    const notFound = rawLines.some((l) => l.startsWith("Place not found"));

    let shortestDistance = null;
    if (distLine) {
      const match = distLine.match(/=\s*(\d+)/);
      if (match) shortestDistance = Number(match[1]);
    }

    const pathList = pathLine
      ? pathLine.replace(/^Path:\s*/, "").split("->").map((s) => s.trim()).filter(Boolean)
      : [];

    const pickupIndex = pickupLine ? Number(pickupLine.split(/\s+/)[1]) : -1;

    const sorted = [];
    const sortHeader = rawLines.findIndex((l) => l.startsWith("Places sorted"));
    if (sortHeader !== -1) {
      for (let i = sortHeader + 1; i < rawLines.length; i++) {
        const line = rawLines[i];
        if (!line || line.startsWith("MATRIX_")) break;
        if (!line.includes(" -> ")) continue;
        const [name, distText] = line.split(" -> ").map((s) => s.trim());
        sorted.push({
          name,
          distance: distText === "Unreachable" ? null : Number(distText),
        });
      }
    }

    const matrices = [];
    const n = places.length;
    for (let i = 0; i < rawLines.length; i++) {
      if (rawLines[i] === "MATRIX_INIT") {
        const rows = [];
        for (let r = 1; r <= n && i + r < rawLines.length; r++) {
          rows.push(
            rawLines[i + r].split(/\s+/).map((val) => (val === "INF" ? null : Number(val)))
          );
        }
        matrices.push({ label: "D(0)", stepName: "Initial", k: -1, rows });
        i += n;
      } else if (rawLines[i].startsWith("MATRIX_STEP ")) {
        const k = Number(rawLines[i].split(/\s+/)[1]);
        const rows = [];
        for (let r = 1; r <= n && i + r < rawLines.length; r++) {
          rows.push(
            rawLines[i + r].split(/\s+/).map((val) => (val === "INF" ? null : Number(val)))
          );
        }
        matrices.push({
          label: `D(${k + 1})`,
          stepName: indexToName[k] || `Node ${k}`,
          k,
          rows,
        });
        i += n;
      }
    }

    let directComparison = null;
    if (pickup === "NONE" && !noRoute && shortestDistance !== null && start !== end) {
      const sObj = places.find((p) => p.name === start);
      const eObj = places.find((p) => p.name === end);
      if (sObj && eObj) {
        const directRoad = effectiveRoads.find(
          (r) => edgeKey(r.from_id, r.to_id) === edgeKey(sObj.id, eObj.id)
        );
        if (directRoad && directRoad.distance > shortestDistance) {
          directComparison = {
            from: start,
            to: end,
            directDistance: directRoad.distance,
            savedKm: directRoad.distance - shortestDistance,
          };
        }
      }
    }

    if (saveHistory && !noRoute && !notFound && shortestDistance !== null && pathList.length >= 2) {
      try {
        await db.query(
          `INSERT INTO deliveries (start_place, pickup_place, end_place, path_text, distance, rush_hour, monsoon)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            start,
            pickup === "NONE" ? null : pickup,
            end,
            pathList.join(" → "),
            shortestDistance,
            rushHour ? 1 : 0,
            monsoon ? 1 : 0,
          ]
        );
      } catch (dbErr) {
        console.error("Could not save delivery history:", dbErr.message);
      }
    }

    res.json({
      shortestDistance,
      path: pathList,
      pickup: pickup === "NONE" ? null : pickup,
      pickupIndex,
      sorted,
      stats,
      matrices,
      nodeNames: indexToName,
      directComparison,
      rushHour,
      monsoon,
      noRoute,
      notFound,
      debug: {
        stdin: inputText.trim(),
        stdout: stdout.trim(),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const PORT = Number(process.env.PORT || 3000);

ensureSchema()
  .then(() => {
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`CampusDropMap is running on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error("Could not initialize CampusDropMap:", err.message);
    process.exit(1);
  });