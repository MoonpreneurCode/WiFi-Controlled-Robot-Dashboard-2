const DEFAULT_PORT = "80";
const COMMAND_TIMEOUT_MS = 1800;
const SENSOR_POLL_MS = 2000;

let robotBaseUrl = "";
let activeCommand = "S";
let commandQueue = Promise.resolve();
let isConnected = false;
let sensorPollTimer = null;
let envChart = null;
let airChart = null;

const maxDataPoints = 10;
const labels = [];
const tempData = [];
const humData = [];
const airData = [];

const ipInput = document.getElementById("robot-ip");
const connectButton = document.getElementById("connect");
const connectionPill = document.getElementById("connection-pill");
const sensorStatus = document.getElementById("sensor-status");
const statusText = document.getElementById("status-text");
const robot = document.getElementById("robot");
const commandButtons = document.querySelectorAll("[data-command]");

const movementClasses = [
    "moving-forward",
    "moving-backward",
    "turning-left",
    "turning-right"
];

const commandLabels = {
    F: "Zooming forward",
    B: "Rolling backward",
    L: "Turning left",
    R: "Turning right",
    S: "Robot stopped"
};

const keyCommands = {
    ArrowUp: "F",
    w: "F",
    W: "F",
    ArrowDown: "B",
    s: "B",
    S: "B",
    ArrowLeft: "L",
    a: "L",
    A: "L",
    ArrowRight: "R",
    d: "R",
    D: "R",
    " ": "S"
};

window.addEventListener("load", initCharts);
connectButton.addEventListener("click", connectRobot);

ipInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
        connectRobot();
    }
});

commandButtons.forEach((button) => {
    const command = button.dataset.command;

    if (command === "S") {
        button.addEventListener("click", () => stopRobot(true));
        return;
    }

    button.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        sendMovement(command);
    });

    button.addEventListener("pointerup", stopRobot);
    button.addEventListener("pointercancel", stopRobot);
    button.addEventListener("lostpointercapture", stopRobot);
});

document.addEventListener("keydown", (event) => {
    if (event.repeat || isTypingInInput(event)) {
        return;
    }

    const command = keyCommands[event.key];

    if (!command) {
        return;
    }

    event.preventDefault();

    if (command === "S") {
        stopRobot(true);
        return;
    }

    sendMovement(command);
});

document.addEventListener("keyup", (event) => {
    if (isTypingInInput(event)) {
        return;
    }

    const command = keyCommands[event.key];

    if (command && command !== "S" && activeCommand === command) {
        stopRobot();
    }
});

window.addEventListener("blur", () => stopRobot(true));

async function connectRobot() {
    const address = normalizeAddress(ipInput.value);

    if (!address) {
        updateConnectionUI(false, "Type the robot IP address first.");
        ipInput.focus();
        return;
    }

    robotBaseUrl = address;
    connectButton.disabled = true;
    connectButton.textContent = "Checking...";
    updateConnectionUI(false, "Looking for your Pico W robot...");

    try {
        await requestRobot("/ping");
        isConnected = true;
        updateConnectionUI(true, "Connected. Hold a direction button to drive.");
        startSensorPolling();
    } catch (error) {
        console.error(error);
        isConnected = false;
        stopSensorPolling();
        updateConnectionUI(false, "Could not reach the robot. Check the IP and Wi-Fi.");
    } finally {
        connectButton.disabled = false;
        connectButton.textContent = isConnected ? "Connected" : "Connect";
    }
}

function normalizeAddress(value) {
    const trimmed = value.trim();

    if (!trimmed) {
        return "";
    }

    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
        return trimmed.replace(/\/+$/, "");
    }

    if (trimmed.includes(":")) {
        return `http://${trimmed}`.replace(/\/+$/, "");
    }

    return `http://${trimmed}:${DEFAULT_PORT}`;
}

function sendMovement(command) {
    activeCommand = command;
    handleCommand(command);
}

function stopRobot(forceSend = false) {
    if (activeCommand === "S" && !forceSend) {
        return;
    }

    activeCommand = "S";
    handleCommand("S");
}

function handleCommand(command) {
    animateRobot(command);
    setActiveButton(command);
    statusText.textContent = commandLabels[command] || "Command sent";

    if (!isConnected || !robotBaseUrl) {
        statusText.textContent = "Connect to the robot before driving.";
        return;
    }

    queueRobotCommand(command);
}

function queueRobotCommand(command) {
    commandQueue = commandQueue
        .catch(() => {})
        .then(() => requestRobot(`/cmd?move=${encodeURIComponent(command)}`))
        .then(() => {
            if (command === "S") {
                statusText.textContent = "Robot stopped";
            }
        })
        .catch((error) => {
            console.error(error);
            isConnected = false;
            stopSensorPolling();
            updateConnectionUI(false, "Command did not reach the robot. Reconnect and try again.");
        });
}

async function requestRobot(path) {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), COMMAND_TIMEOUT_MS);

    try {
        const response = await fetch(`${robotBaseUrl}${path}`, {
            method: "GET",
            cache: "no-store",
            signal: controller.signal
        });

        if (!response.ok) {
            throw new Error(`Robot returned ${response.status}`);
        }

        return response.text();
    } finally {
        window.clearTimeout(timeoutId);
    }
}

function updateConnectionUI(connected, message) {
    connectButton.classList.toggle("connected", connected);
    connectionPill.textContent = connected ? "Wi-Fi Connected" : "Waiting for IP";
    connectionPill.classList.toggle("connected", connected);
    sensorStatus.textContent = connected ? "Online" : "Offline";
    sensorStatus.classList.toggle("online", connected);
    statusText.textContent = message;
}

function startSensorPolling() {
    stopSensorPolling();
    readSensorData();
    sensorPollTimer = window.setInterval(readSensorData, SENSOR_POLL_MS);
}

function stopSensorPolling() {
    if (sensorPollTimer) {
        window.clearInterval(sensorPollTimer);
        sensorPollTimer = null;
    }

    sensorStatus.textContent = "Offline";
    sensorStatus.classList.remove("online");
}

async function readSensorData() {
    if (!isConnected || !robotBaseUrl) {
        return;
    }

    try {
        const payload = await requestRobot("/data");
        handleIncomingData(payload);
    } catch (error) {
        console.error(error);
        sensorStatus.textContent = "No Data";
        sensorStatus.classList.remove("online");
    }
}

function initCharts() {
    if (typeof Chart === "undefined") {
        console.warn("Chart.js is not loaded. Sensor values will still update.");
        return;
    }

    envChart = new Chart(document.getElementById("envChart"), {
        type: "line",
        data: {
            labels,
            datasets: [
                {
                    label: "Temp",
                    data: tempData,
                    borderColor: "#e85d04",
                    backgroundColor: "rgba(232, 93, 4, 0.18)",
                    fill: true,
                    tension: 0.3,
                    pointRadius: 2
                },
                {
                    label: "Hum",
                    data: humData,
                    borderColor: "#1fb5ac",
                    backgroundColor: "rgba(31, 181, 172, 0.18)",
                    fill: true,
                    tension: 0.3,
                    pointRadius: 2
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: { x: { display: false } }
        }
    });

    airChart = new Chart(document.getElementById("airChart"), {
        type: "line",
        data: {
            labels,
            datasets: [
                {
                    label: "Air",
                    data: airData,
                    borderColor: "#12355b",
                    backgroundColor: "rgba(18, 53, 91, 0.16)",
                    fill: true,
                    tension: 0.3,
                    pointRadius: 2
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: { x: { display: false } }
        }
    });
}

function handleIncomingData(value) {
    const parts = value.split(",");

    let nT = document.getElementById("temp").innerText;
    let nH = document.getElementById("hum").innerText;
    let nA = document.getElementById("air").innerText;
    let safetyState = null;
    let safetyMessage = "";

    parts.forEach((part) => {
        if (part.startsWith("T:")) {
            nT = part.substring(2);
            document.getElementById("temp").innerText = nT;
        }

        if (part.startsWith("H:")) {
            nH = part.substring(2);
            document.getElementById("hum").innerText = nH;
        }

        if (part.startsWith("A:")) {
            nA = part.substring(2);
            document.getElementById("air").innerText = nA;
        }

        if (part.startsWith("SAFE:")) {
            safetyState = part.substring(5);
        }

        if (part.startsWith("MSG:")) {
            safetyMessage = part.substring(4);
        }
    });

    const tv = parseFloat(nT);
    const hv = parseFloat(nH);
    const av = parseFloat(nA);

    if ([tv, hv, av].every((num) => !Number.isNaN(num))) {
        if (safetyState !== null) {
            updateSafetyFromPico(safetyState === "1", safetyMessage);
        } else {
            updateSafety(tv, hv, av);
        }

        updateCharts(tv, hv, av);
        sensorStatus.textContent = "Online";
        sensorStatus.classList.add("online");
    }
}

function updateCharts(t, h, a) {
    labels.push(new Date().toLocaleTimeString());
    tempData.push(t);
    humData.push(h);
    airData.push(a);

    if (labels.length > maxDataPoints) {
        labels.shift();
        tempData.shift();
        humData.shift();
        airData.shift();
    }

    envChart?.update("none");
    airChart?.update("none");
}

function updateSafety(t, h, a) {
    const tempLimit = 32;
    const humLimit = 80;
    const airLimit = 1000;
    const isDanger = t > tempLimit || h > humLimit || a > airLimit;

    if (isDanger && t > tempLimit) {
        updateSafetyFromPico(true, "DANGER: High Temp!");
    } else if (isDanger && h > humLimit) {
        updateSafetyFromPico(true, "DANGER: High Humidity!");
    } else if (isDanger && a > airLimit) {
        updateSafetyFromPico(true, "DANGER: Smoke Detected!");
    } else {
        updateSafetyFromPico(false, "Status: Normal");
    }
}

function updateSafetyFromPico(isDanger, message) {
    const gLed = document.getElementById("led-green");
    const rLed = document.getElementById("led-red");
    const msg = document.getElementById("alert-msg");

    if (isDanger) {
        gLed.classList.remove("blinking");
        rLed.classList.add("blinking");
        msg.innerText = message || "DANGER ALERT";
        msg.classList.add("alert-danger");
    } else {
        gLed.classList.add("blinking");
        rLed.classList.remove("blinking");
        msg.innerText = message || "Status: Normal";
        msg.classList.remove("alert-danger");
    }
}

function animateRobot(command) {
    robot.classList.remove(...movementClasses);

    if (command === "F") {
        robot.classList.add("moving-forward");
    }

    if (command === "B") {
        robot.classList.add("moving-backward");
    }

    if (command === "L") {
        robot.classList.add("turning-left");
    }

    if (command === "R") {
        robot.classList.add("turning-right");
    }
}

function setActiveButton(command) {
    commandButtons.forEach((button) => {
        button.classList.toggle("active", button.dataset.command === command && command !== "S");
    });
}

function isTypingInInput(event) {
    const tagName = event.target.tagName;
    return tagName === "INPUT" || tagName === "TEXTAREA" || event.target.isContentEditable;
}
