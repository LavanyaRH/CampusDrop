# CampusDropMap

CampusDropMap is the same CampusDrop application with deployment configuration for Render and TiDB Cloud. The HTML interface and C++ shortest-path algorithm are retained. The Node/Express server now reads database credentials from environment variables, supports TiDB TLS, creates/migrates its tables without dropping data, seeds NovaCity when the database is empty, and listens on Render's assigned port.

## Deploy with Render + TiDB Cloud

1. Create a TiDB Cloud Starter cluster and a database named `campusdrop`.
2. In TiDB Cloud, open **Connect** and copy the host, port, username and password for a Node.js/MySQL connection. Use the public endpoint and TLS-enabled connection details.
3. Push the contents of this folder to a GitHub repository named `CampusDropMap` (do not commit `.env` or passwords).
4. In Render, choose **New → Blueprint** and connect that GitHub repository. Render will read `render.yaml` and configure the web service.
5. In the Render service's **Environment** tab, set `TIDB_HOST`, `TIDB_USER`, and `TIDB_PASSWORD` to the values from TiDB Cloud. Confirm `TIDB_PORT=4000` and `TIDB_DATABASE=campusdrop` (adjust the port if TiDB's Connect panel specifies a different one).
6. Deploy. The build command installs Node dependencies and compiles `campusdrop.cpp` into the Linux executable used by the server.

The server automatically creates the required tables and loads the default NovaCity map only if the `places` table is empty. You may also run `campusdrop.sql` in the TiDB SQL Editor to initialize the schema and sample map. The SQL file contains no DROP statements.

## Local development

- Install Node.js 20+ and a C++ compiler such as g++.
- Copy `.env.example` to `.env` and fill in your TiDB connection values.
- Run `npm install`.
- Compile the algorithm: `g++ -std=c++17 -O2 campusdrop.cpp -o campusdrop` (Windows: compile to `campusdrop.exe` with your installed compiler).
- Run `npm start`.
- Open `http://localhost:3000`.

## Important notes

- Never commit `.env`, database passwords, or private connection strings.
- Keep the TiDB cluster running and allow the Render service to connect using the cluster's public connection endpoint.
- Render free web services may sleep when idle; the first request after inactivity can take longer.
- The app's map presets, road management, routing, complexity demonstration, delivery history and CSV export remain part of the original project.
