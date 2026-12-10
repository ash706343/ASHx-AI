// Alarm and Windows Notification Service for TaskPilot

export const SOUND_PRESETS = [
    { id: "digital", name: "Classic Digital Clock", desc: "Urgent digital clock alarm beeps" },
    { id: "chime", name: "Melodic Chime", desc: "Gentle pleasant bells" },
    { id: "siren", name: "Emergency Siren", desc: "High-priority alternating siren" },
    { id: "electronic", name: "Cyber Electronic", desc: "Sharp futuristic tech beeps" },
    { id: "radar", name: "Sonar Radar", desc: "Deep resonance sonar ping" },
];

class AlarmSoundEngine {
    constructor() {
        this.audioCtx = null;
        this.isPlaying = false;
        this.loopTimer = null;
        this.stopTimeout = null;
        this.soundType = typeof window !== "undefined" ? (localStorage.getItem("taskpilot_alarm_sound") || "digital") : "digital";
        this.previewTimeout = null;

        // Auto-unlock audio on user gesture for Chrome Autoplay compliance
        if (typeof window !== "undefined") {
            const unlockHandler = () => {
                this.initContext();
                window.removeEventListener("click", unlockHandler);
                window.removeEventListener("keydown", unlockHandler);
                window.removeEventListener("touchstart", unlockHandler);
            };
            window.addEventListener("click", unlockHandler);
            window.addEventListener("keydown", unlockHandler);
            window.addEventListener("touchstart", unlockHandler);
        }
    }

    getSoundType() {
        return this.soundType;
    }

    setSoundType(type) {
        this.soundType = type;
        if (typeof window !== "undefined") {
            localStorage.setItem("taskpilot_alarm_sound", type);
        }
    }

    initContext() {
        if (!this.audioCtx) {
            const AudioCtxClass = window.AudioContext || window.webkitAudioContext;
            if (AudioCtxClass) {
                this.audioCtx = new AudioCtxClass();
            }
        }
        if (this.audioCtx && this.audioCtx.state === 'suspended') {
            this.audioCtx.resume();
        }
    }

    // 1. Digital Alarm (Classic clock)
    playDigitalPattern() {
        if (!this.audioCtx) return;
        const now = this.audioCtx.currentTime;

        const emitBeep = (freq, startTime, duration) => {
            try {
                const osc = this.audioCtx.createOscillator();
                const gain = this.audioCtx.createGain();
                osc.type = 'sawtooth';
                osc.frequency.setValueAtTime(freq, startTime);
                gain.gain.setValueAtTime(0.4, startTime);
                gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);
                osc.connect(gain);
                gain.connect(this.audioCtx.destination);
                osc.start(startTime);
                osc.stop(startTime + duration);
            } catch (e) {}
        };

        emitBeep(940, now + 0.00, 0.12);
        emitBeep(940, now + 0.18, 0.12);
        emitBeep(940, now + 0.36, 0.12);
        emitBeep(1150, now + 0.54, 0.16);
    }

    // 2. Melodic Chime (Bell arpeggio)
    playChimePattern() {
        if (!this.audioCtx) return;
        const now = this.audioCtx.currentTime;
        const notes = [587.33, 739.99, 880.00, 1174.66]; // D5, F#5, A5, D6

        notes.forEach((freq, i) => {
            try {
                const osc = this.audioCtx.createOscillator();
                const gain = this.audioCtx.createGain();
                osc.type = 'sine';
                osc.frequency.setValueAtTime(freq, now + i * 0.18);
                gain.gain.setValueAtTime(0.45, now + i * 0.18);
                gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.18 + 0.8);
                osc.connect(gain);
                gain.connect(this.audioCtx.destination);
                osc.start(now + i * 0.18);
                osc.stop(now + i * 0.18 + 0.8);
            } catch (e) {}
        });
    }

    // 3. Siren (Emergency alternating warble)
    playSirenPattern() {
        if (!this.audioCtx) return;
        const now = this.audioCtx.currentTime;
        try {
            const osc = this.audioCtx.createOscillator();
            const gain = this.audioCtx.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(800, now);
            osc.frequency.linearRampToValueAtTime(1400, now + 0.4);
            osc.frequency.linearRampToValueAtTime(800, now + 0.8);
            gain.gain.setValueAtTime(0.4, now);
            gain.gain.exponentialRampToValueAtTime(0.01, now + 0.85);
            osc.connect(gain);
            gain.connect(this.audioCtx.destination);
            osc.start(now);
            osc.stop(now + 0.85);
        } catch (e) {}
    }

    // 4. Cyber Electronic (Sharp tech triple beeps)
    playElectronicPattern() {
        if (!this.audioCtx) return;
        const now = this.audioCtx.currentTime;
        const freqs = [1200, 1500, 1850];

        freqs.forEach((f, i) => {
            try {
                const osc = this.audioCtx.createOscillator();
                const gain = this.audioCtx.createGain();
                osc.type = 'square';
                osc.frequency.setValueAtTime(f, now + i * 0.12);
                gain.gain.setValueAtTime(0.25, now + i * 0.12);
                gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.12 + 0.1);
                osc.connect(gain);
                gain.connect(this.audioCtx.destination);
                osc.start(now + i * 0.12);
                osc.stop(now + i * 0.12 + 0.1);
            } catch (e) {}
        });
    }

    // 5. Radar (Deep resonance sonar ping)
    playRadarPattern() {
        if (!this.audioCtx) return;
        const now = this.audioCtx.currentTime;
        try {
            const osc = this.audioCtx.createOscillator();
            const gain = this.audioCtx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(480, now);
            gain.gain.setValueAtTime(0.6, now);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.2);
            osc.connect(gain);
            gain.connect(this.audioCtx.destination);
            osc.start(now);
            osc.stop(now + 1.2);
        } catch (e) {}
    }

    dispatchCurrentTone() {
        switch (this.soundType) {
            case "chime":
                this.playChimePattern();
                break;
            case "siren":
                this.playSirenPattern();
                break;
            case "electronic":
                this.playElectronicPattern();
                break;
            case "radar":
                this.playRadarPattern();
                break;
            case "digital":
            default:
                this.playDigitalPattern();
                break;
        }
    }

    startAlarm() {
        this.initContext();
        if (this.audioCtx && this.audioCtx.state === 'suspended') {
            this.audioCtx.resume();
        }

        // Cancel any preview timeout immediately
        if (this.previewTimeout) {
            clearTimeout(this.previewTimeout);
            this.previewTimeout = null;
        }

        if (this.isPlaying) return;
        this.isPlaying = true;

        // Play initial burst immediately
        this.dispatchCurrentTone();

        const intervalMs = this.soundType === "radar" ? 1800 : (this.soundType === "chime" ? 1600 : 1200);

        this.loopTimer = setInterval(() => {
            if (this.isPlaying) {
                if (this.audioCtx && this.audioCtx.state === 'suspended') {
                    this.audioCtx.resume();
                }
                this.dispatchCurrentTone();
            }
        }, intervalMs);
    }

    stopAlarm() {
        this.isPlaying = false;
        if (this.loopTimer) {
            clearInterval(this.loopTimer);
            this.loopTimer = null;
        }
        if (this.stopTimeout) {
            clearTimeout(this.stopTimeout);
            this.stopTimeout = null;
        }
        if (this.previewTimeout) {
            clearTimeout(this.previewTimeout);
            this.previewTimeout = null;
        }
    }

    previewSound(type) {
        this.initContext();
        const prevType = this.soundType;
        this.soundType = type;
        this.stopAlarm();

        this.isPlaying = true;
        this.dispatchCurrentTone();

        const intervalMs = type === "radar" ? 1800 : (type === "chime" ? 1600 : 1200);
        this.loopTimer = setInterval(() => {
            if (this.isPlaying) {
                this.dispatchCurrentTone();
            }
        }, intervalMs);

        this.previewTimeout = setTimeout(() => {
            this.stopAlarm();
            this.soundType = prevType;
        }, 3600);
    }
}

export const alarmEngine = new AlarmSoundEngine();

/**
 * Request permission for Windows OS notifications.
 */
export async function requestWindowsNotificationPermission() {
    if (!("Notification" in window)) {
        return false;
    }
    if (Notification.permission === "granted") {
        return true;
    }
    if (Notification.permission !== "denied") {
        const res = await Notification.requestPermission();
        return res === "granted";
    }
    return false;
}

/**
 * Triggers a native notification that routes into the Windows Notification Panel (Action Center).
 * Note: `requireInteraction: true` makes Windows keep the notification in the Action Center.
 */
export function sendWindowsNotification(title, message, tag = null, onClickCallback = null) {
    if (!("Notification" in window)) return null;

    if (Notification.permission === "granted") {
        try {
            const notif = new Notification(title, {
                body: message,
                icon: "/vite.svg",
                badge: "/vite.svg",
                tag: tag || `taskpilot-reminder-${Date.now()}`,
                renotify: true,
                requireInteraction: true // Stays in the Windows Action Center until clicked or dismissed
            });

            notif.onclick = () => {
                window.focus();
                if (typeof onClickCallback === "function") {
                    onClickCallback();
                }
                notif.close();
            };

            return notif;
        } catch (e) {
            console.error("Error creating Windows Notification:", e);
        }
    } else if (Notification.permission === "default") {
        Notification.requestPermission();
    }
    return null;
}

/**
 * Parses time string (e.g. "14:30", "02:30 PM", "9:00am") into minutes since midnight.
 */
export function parseTimeToMinutes(timeStr) {
    if (!timeStr) return null;
    const clean = timeStr.trim().toLowerCase();

    // Check for 12-hour format with am/pm
    const match12 = clean.match(/^(\d{1,2}):(\d{2})\s*(am|pm)$/);
    if (match12) {
        let h = parseInt(match12[1], 10);
        const m = parseInt(match12[2], 10);
        const ampm = match12[3];
        if (ampm === "pm" && h < 12) h += 12;
        if (ampm === "am" && h === 12) h = 0;
        return h * 60 + m;
    }

    // Check for 24-hour format HH:MM
    const match24 = clean.match(/^(\d{1,2}):(\d{2})$/);
    if (match24) {
        const h = parseInt(match24[1], 10);
        const m = parseInt(match24[2], 10);
        return h * 60 + m;
    }

    return null;
}

/**
 * Converts minutes since midnight to standard HH:MM (24-hour string).
 */
export function minutesToHHMM(mins) {
    const h = Math.floor(mins / 60) % 24;
    const m = mins % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
