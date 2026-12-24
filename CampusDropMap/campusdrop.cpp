#include <iostream>
#include <string>
#include <chrono>
using namespace std;

const int MAX = 10;
const int INF = 99999;

struct Stop {
    string name;
    int distance;
};

void copyMatrix(int src[MAX][MAX], int dest[MAX][MAX], int n) {
    for (int i = 0; i < n; i++) {
        for (int j = 0; j < n; j++) {
            dest[i][j] = src[i][j];
        }
    }
}

void printMatrix(int dist[MAX][MAX], int n, const string& label) {
    cout << label << "\n";
    for (int i = 0; i < n; i++) {
        for (int j = 0; j < n; j++) {
            if (j > 0) cout << " ";
            if (dist[i][j] >= INF) cout << "INF";
            else cout << dist[i][j];
        }
        cout << "\n";
    }
}

// 1. Floyd-Warshall: shortest distance + next hop between EVERY pair of places
void floydWarshall(int dist[MAX][MAX], int nextNode[MAX][MAX],
                   int snapshots[MAX + 1][MAX][MAX], int n,
                   int& fwChecks, int& fwUpdates) {
    copyMatrix(dist, snapshots[0], n);
    for (int k = 0; k < n; k++) {          // k = middle place
        for (int i = 0; i < n; i++) {      // i = start place
            for (int j = 0; j < n; j++) {  // j = end place
                fwChecks++;
                if (dist[i][k] < INF && dist[k][j] < INF &&
                    dist[i][k] + dist[k][j] < dist[i][j]) {
                    dist[i][j] = dist[i][k] + dist[k][j];
                    nextNode[i][j] = nextNode[i][k];
                    fwUpdates++;
                }
            }
        }
        copyMatrix(dist, snapshots[k + 1], n);
    }
}

// 2. Selection Sort: sort stops from nearest to farthest
void sortStops(Stop stops[], int n, int& sortComparisons) {
    for (int i = 0; i < n - 1; i++) {
        int minIdx = i;
        for (int j = i + 1; j < n; j++) {
            sortComparisons++;
            if (stops[j].distance < stops[minIdx].distance) {
                minIdx = j;
            }
        }
        Stop temp = stops[i];
        stops[i] = stops[minIdx];
        stops[minIdx] = temp;
    }
}

// 3. Linear Search: find index of a place by name
int searchStop(string names[], int n, string target, int& searchSteps) {
    for (int i = 0; i < n; i++) {
        searchSteps++;
        if (names[i] == target) {
            return i;
        }
    }
    return -1;
}

int printLeg(int from, int to, int nextNode[MAX][MAX], string names[]) {
    int curr = from;
    int steps = 0;
    while (curr != to && curr != -1 && steps < MAX) {
        curr = nextNode[curr][to];
        if (curr == -1) break;
        cout << " -> " << names[curr];
        steps++;
    }
    return steps;
}

int main() {
    int n, m;
    string names[MAX];
    int dist[MAX][MAX];
    int nextNode[MAX][MAX];
    int snapshots[MAX + 1][MAX][MAX];

    cout << "Enter number of places (max 10): ";
    cin >> n;
    if (n < 1 || n > MAX) {
        cout << "\nInvalid number of places.\n";
        return 0;
    }

    cout << "Enter single-word place names:\n";
    for (int i = 0; i < n; i++) {
        cout << i << ": ";
        cin >> names[i];
    }

    // Initialize distance and nextNode matrices
    for (int i = 0; i < n; i++) {
        for (int j = 0; j < n; j++) {
            if (i == j) {
                dist[i][j] = 0;
                nextNode[i][j] = i;
            } else {
                dist[i][j] = INF;
                nextNode[i][j] = -1;
            }
        }
    }

    cout << "Enter number of roads: ";
    cin >> m;

    cout << "Enter each road as: from_index to_index distance\n";
    for (int i = 0; i < m; i++) {
        int u, v, w;
        cin >> u >> v >> w;
        if (u >= 0 && u < n && v >= 0 && v < n && u != v && w >= 0 && w < dist[u][v]) {
            dist[u][v] = w;
            dist[v][u] = w;       // road goes both ways
            nextNode[u][v] = v;
            nextNode[v][u] = u;
        }
    }

    string startName, pickupName, endName;
    cout << "Enter start place name: ";
    cin >> startName;
    cout << "Enter pickup place name (or NONE): ";
    cin >> pickupName;
    cout << "Enter destination place name: ";
    cin >> endName;

    int fwChecks = 0;
    int fwUpdates = 0;
    int sortComparisons = 0;
    int searchSteps = 0;

    // Time pure algorithm execution (no printing inside timer)
    auto t1 = chrono::high_resolution_clock::now();

    floydWarshall(dist, nextNode, snapshots, n, fwChecks, fwUpdates);

    int start = searchStop(names, n, startName, searchSteps);
    int pickup = (pickupName == "NONE") ? -1 : searchStop(names, n, pickupName, searchSteps);
    int end = searchStop(names, n, endName, searchSteps);

    if (start == -1 || end == -1 || (pickupName != "NONE" && pickup == -1)) {
        cout << "\nPlace not found!\n";
        return 0;
    }

    Stop stops[MAX];
    for (int i = 0; i < n; i++) {
        stops[i].name = names[i];
        stops[i].distance = dist[start][i];
    }
    sortStops(stops, n, sortComparisons);

    auto t2 = chrono::high_resolution_clock::now();
    long long timeNs = chrono::duration_cast<chrono::nanoseconds>(t2 - t1).count();

    bool reachable = (pickup == -1)
        ? (dist[start][end] < INF)
        : (dist[start][pickup] < INF && dist[pickup][end] < INF);

    if (!reachable) {
        cout << "\nNo route available.\n";
    } else if (pickup == -1) {
        cout << "\nShortest distance from " << names[start]
             << " to " << names[end] << " = " << dist[start][end] << "\n";
        cout << "Path: " << names[start];
        printLeg(start, end, nextNode, names);
        cout << "\nPICKUP_INDEX -1\n";
    } else {
        int totalDist = dist[start][pickup] + dist[pickup][end];
        cout << "\nShortest distance from " << names[start]
             << " via " << names[pickup]
             << " to " << names[end] << " = " << totalDist << "\n";
        cout << "Path: " << names[start];
        int pickupIdx = printLeg(start, pickup, nextNode, names);
        printLeg(pickup, end, nextNode, names);
        cout << "\nPICKUP_INDEX " << pickupIdx << "\n";
    }

    cout << "STATS fw_checks=" << fwChecks
         << " fw_updates=" << fwUpdates
         << " sort_comparisons=" << sortComparisons
         << " search_steps=" << searchSteps
         << " time_ns=" << timeNs << "\n";

    cout << "\nPlaces sorted from nearest to farthest from " << names[start] << ":\n";
    for (int i = 0; i < n; i++) {
        cout << stops[i].name << " -> ";
        if (stops[i].distance >= INF)
            cout << "Unreachable\n";
        else
            cout << stops[i].distance << "\n";
    }

    // Print step-by-step Floyd-Warshall matrices
    cout << "\n";
    printMatrix(snapshots[0], n, "MATRIX_INIT");
    for (int k = 0; k < n; k++) {
        printMatrix(snapshots[k + 1], n, "MATRIX_STEP " + to_string(k));
    }

    return 0;
}