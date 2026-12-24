-- CampusDropMap database setup for TiDB Cloud / MySQL.
-- Safe to run on an existing database: no DROP TABLE statements are used.
CREATE DATABASE IF NOT EXISTS campusdrop;
USE campusdrop;

CREATE TABLE IF NOT EXISTS places (
  id INT PRIMARY KEY,
  name VARCHAR(50) NOT NULL UNIQUE,
  zone VARCHAR(30) NOT NULL DEFAULT 'other',
  x INT NOT NULL DEFAULT 0,
  y INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS roads (
  id INT AUTO_INCREMENT PRIMARY KEY,
  from_id INT NOT NULL,
  to_id INT NOT NULL,
  distance INT NOT NULL,
  blocked TINYINT(1) NOT NULL DEFAULT 0,
  UNIQUE KEY unique_road (from_id, to_id),
  CONSTRAINT fk_roads_from_place FOREIGN KEY (from_id) REFERENCES places(id),
  CONSTRAINT fk_roads_to_place FOREIGN KEY (to_id) REFERENCES places(id)
);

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
);

-- Seed NovaCity only when the places table is empty. Existing map data is preserved.
INSERT IGNORE INTO places (id, name, zone, x, y) VALUES
(0, 'Gate', 'hub', 100, 355),
(1, 'Bakery', 'food', 150, 195),
(2, 'Mall', 'shop', 295, 95),
(3, 'Park', 'park', 465, 115),
(4, 'Station', 'transit', 345, 375),
(5, 'Library', 'study', 415, 240),
(6, 'Hospital', 'care', 615, 345),
(7, 'Tower', 'sky', 700, 155);

INSERT IGNORE INTO roads (from_id, to_id, distance, blocked) VALUES
(0, 1, 4, 0), (0, 4, 10, 0), (0, 5, 11, 0),
(1, 2, 4, 0), (1, 5, 3, 0), (2, 3, 5, 0),
(2, 5, 6, 0), (3, 5, 3, 0), (3, 7, 4, 0),
(4, 5, 2, 0), (4, 6, 5, 0), (5, 6, 4, 0),
(5, 7, 12, 0), (6, 7, 5, 0);
