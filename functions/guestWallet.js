"use strict";

const {createHash, randomBytes, scrypt, timingSafeEqual} = require("node:crypto");
const {promisify} = require("node:util");
const derive = promisify(scrypt);

const SITE = "main";
const PRIVATE = "admin/guestAccess";
const ISSUE_ROLES = new Set(["agent", "manager", "club_owner", "super_admin"]);
const MAX_CHIPS = 10_000_000;
const CODE_LIFETIME = 7 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW = 15 * 60 * 1000;
const SIGNUP_WINDOW = 60 * 60 * 1000;
const SIGNUP_LIMIT = 24;
const HASH_BYTES = 32;
const hash = value => createHash("sha256").update(value).digest("hex");
const cents = value => Math.round(Number(value) * 100);
const mayIssue = member => member?.status === "approved" && !member.isBot && ISSUE_ROLES.has(member.role);
const defaultGuestName = uid => "אורח " + uid.slice(2, 8).toUpperCase();
const needsGuestNickname = (uid, profile) => !profile.guestNicknameChosen && profile.username === defaultGuestName(uid);

function createGuestWallet({db, auth, HttpsError, now = Date.now}) {
    const fail = (code, message) => { throw new HttpsError(code, message); };
    const memberRef = uid => db.doc(`memberships/${uid}_${SITE}`);
    const userRef = uid => db.doc(`users/${uid}`);
    const privateRef = (kind, key) => db.doc(`${PRIVATE}/${kind}/${key}`);
    const read = snapshot => snapshot.exists ? snapshot.data() : null;
    let signingReady;

    function credentials(input) {
        const username = typeof input.username === "string" ? input.username.normalize("NFKC").trim() : "";
        const password = input.password;
        if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]{2,23}$/u.test(username) ||
            typeof password !== "string" || password.length < 10 || password.length > 128) {
            fail("invalid-argument", "בחרו שם משתמש של 3–24 אותיות או ספרות וסיסמה של 10 תווים לפחות");
        }
        const key = hash(username.toLowerCase());
        return {username, password, key, ref: privateRef("accounts", key)};
    }

    async function matchPassword(password, account) {
        const salt = account?.salt || "708a062ab6210f66868e0d1f2632794a";
        const expected = Buffer.from(account?.passwordHash || "0".repeat(HASH_BYTES * 2), "hex");
        const actual = await derive(password, salt, HASH_BYTES);
        return expected.length === actual.length && timingSafeEqual(expected, actual) && !!account;
    }

    async function tokenFor(uid) {
        return auth.createCustomToken(uid, {guest: true});
    }

    function playerFor(uid, username, at) {
        return {username, role: "player", status: "approved", isBot: false,
            stats: {gamesPlayed: 0, gamesWon: 0, totalProfit: 0}, joinedAt: at,
            playerId: "G-" + uid.slice(2, 14).toUpperCase()};
    }

    async function prepareAccount(details, at) {
        const uid = "g_" + randomBytes(18).toString("hex");
        const salt = randomBytes(16).toString("hex");
        const passwordHash = (await derive(details.password, salt, HASH_BYTES)).toString("hex");
        const player = playerFor(uid, details.username, at);
        const token = await tokenFor(uid);
        return {uid, player, token, ref: details.ref, secret: {uid, salt, passwordHash}};
    }

    function writeAccount(tx, account, balance, link = {}) {
        const {uid, player, ref, secret} = account;
        tx.create(userRef(uid), {...player, isGuest: true});
        tx.create(memberRef(uid), {...player, uid, clubId: SITE, balance, ...link});
        tx.create(ref, secret);
    }

    async function countSignup(tx, request, at) {
        const limit = privateRef("signupLimits", hash(String(request.rawRequest?.ip || "unknown")));
        const current = read(await tx.get(limit));
        const tries = current?.until > at ? current.tries : 0;
        if (tries >= SIGNUP_LIMIT) fail("resource-exhausted", "בוצעו יותר מדי ניסיונות ליצירת חשבון. נסו שוב מאוחר יותר");
        tx.set(limit, {tries: tries + 1, until: tries ? current.until : at + SIGNUP_WINDOW});
    }

    function guestNickname(value) {
        const nickname = typeof value === "string" ? value.normalize("NFKC").trim().replace(/\s+/g, " ") : "";
        if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .'’׳״_-]{1,19}$/u.test(nickname)) {
            fail("invalid-argument", "בחרו שם או כינוי של 2 עד 20 תווים. אפשר להשתמש באותיות, בספרות וברווחים");
        }
        return nickname;
    }

    function writeGuestNickname(tx, user, member, username) {
        tx.update(user, {username, guestNicknameChosen: true});
        tx.update(member, {username});
    }

    async function deviceGuest(input, request, at) {
        if (typeof input.key !== "string" || !/^[0-9a-f]{64}$/.test(input.key)) {
            fail("invalid-argument", "לא ניתן לפתוח כניסת אורח במכשיר הזה");
        }
        const uid = "d_" + hash("rummikube-device:" + input.key).slice(0, 48);
        if (request.auth && request.auth.uid !== uid) fail("failed-precondition", "אתם כבר מחוברים לחשבון");
        const marker = privateRef("devices", uid);
        const user = userRef(uid);
        const member = memberRef(uid);
        const nickname = input.nickname === undefined ? null : guestNickname(input.nickname);
        const waitingForName = await db.runTransaction(async tx => {
            const [device, profile, membership] = await Promise.all([tx.get(marker), tx.get(user), tx.get(member)]);
            if (device.exists) {
                if (device.data().registered || !profile.exists || read(membership)?.status !== "approved") {
                    fail("permission-denied", "כניסת האורח הזו אינה זמינה. אם בחרתם שם משתמש, התחברו איתו");
                }
                if (needsGuestNickname(uid, profile.data())) {
                    if (nickname) writeGuestNickname(tx, user, member, nickname);
                    else if (input.chooseNickname === true) return true;
                }
                return false;
            }
            if (profile.exists || membership.exists) fail("failed-precondition", "לא ניתן לפתוח כניסת אורח במכשיר הזה");
            if (input.chooseNickname === true && !nickname) return true;
            await countSignup(tx, request, at);
            const player = playerFor(uid, nickname || defaultGuestName(uid), at);
            tx.create(user, {...player, isGuest: true, deviceGuest: true, guestNicknameChosen: !!nickname});
            tx.create(member, {...player, uid, clubId: SITE, balance: 0});
            tx.create(marker, {registered: false});
            return false;
        });
        if (waitingForName) return {needsNickname: true};
        return {token: await tokenFor(uid)};
    }

    async function nameExistingGuest(input, uid) {
        if (!uid) fail("unauthenticated", "יש להתחבר כדי לבחור שם שחקן");
        const username = guestNickname(input.nickname);
        const user = userRef(uid);
        const member = memberRef(uid);
        return db.runTransaction(async tx => {
            const [device, profile, membership] = await Promise.all([
                tx.get(privateRef("devices", uid)), tx.get(user), tx.get(member),
            ]);
            if (!device.exists || device.data().registered || !profile.exists || read(membership)?.status !== "approved") {
                fail("permission-denied", "אפשר לבחור שם במסך הזה רק עבור חשבון אורח פעיל");
            }
            if (!needsGuestNickname(uid, profile.data())) return {username: profile.data().username};
            writeGuestNickname(tx, user, member, username);
            return {username};
        });
    }

    async function linkDeviceGuest(details, request, at) {
        const uid = request.auth.uid;
        const marker = privateRef("devices", uid);
        const device = read(await marker.get());
        if (!device || device.registered) fail("failed-precondition", "אתם כבר מחוברים לחשבון");
        await db.runTransaction(tx => countSignup(tx, request, at));
        const salt = randomBytes(16).toString("hex");
        const passwordHash = (await derive(details.password, salt, HASH_BYTES)).toString("hex");
        const member = memberRef(uid);
        const user = userRef(uid);
        const username = await db.runTransaction(async tx => {
            const [current, account, profile, membership] = await Promise.all([
                tx.get(marker), tx.get(details.ref), tx.get(user), tx.get(member),
            ]);
            if (!current.exists || current.data().registered || !profile.exists || read(membership)?.status !== "approved") {
                fail("failed-precondition", "לא ניתן לשמור את חשבון האורח");
            }
            if (account.exists) fail("already-exists", "שם המשתמש תפוס. בחרו שם אחר");
            tx.create(details.ref, {uid, salt, passwordHash});
            tx.update(marker, {registered: true});
            const displayName = needsGuestNickname(uid, profile.data()) ? details.username : profile.data().username;
            tx.update(user, {username: displayName, deviceGuest: false});
            tx.update(member, {username: displayName});
            return displayName;
        });
        return {linked: true, username};
    }

    async function signup(input, request, at) {
        const details = credentials(input);
        if (request.auth) return linkDeviceGuest(details, request, at);
        await db.runTransaction(tx => countSignup(tx, request, at));
        if ((await details.ref.get()).exists) fail("already-exists", "שם המשתמש תפוס. התחברו אליו או בחרו שם אחר");
        const account = await prepareAccount(details, at);
        await db.runTransaction(async tx => {
            if ((await tx.get(details.ref)).exists) fail("already-exists", "שם המשתמש תפוס. התחברו אליו או בחרו שם אחר");
            writeAccount(tx, account, 0);
        });
        return {token: account.token};
    }

    async function login(input, request, at) {
        const {password, ref, key} = credentials(input);
        const ipKey = hash(String(request.rawRequest?.ip || "unknown"));
        const limit = privateRef("loginLimits", ipKey);
        const usernameLimit = privateRef("accountLimits", key);
        const account = await db.runTransaction(async tx => {
            const [limitSnapshot, accountSnapshot, nameSnapshot] = await Promise.all([
                tx.get(limit), tx.get(ref), tx.get(usernameLimit),
            ]);
            const current = read(limitSnapshot);
            const nameLimit = read(nameSnapshot);
            const tries = current?.until > at ? current.tries : 0;
            const nameTries = nameLimit?.until > at ? nameLimit.tries : 0;
            if (tries >= 80 || nameTries >= 12) fail("resource-exhausted", "יותר מדי ניסיונות. נסו שוב מאוחר יותר");
            tx.set(limit, {tries: tries + 1, until: tries ? current.until : at + LOGIN_WINDOW});
            if (accountSnapshot.exists) {
                tx.set(usernameLimit, {tries: nameTries + 1, until: nameTries ? nameLimit.until : at + LOGIN_WINDOW});
            }
            return read(accountSnapshot);
        });
        if (!await matchPassword(password, account)) fail("unauthenticated", "שם המשתמש או הסיסמה שגויים");
        const member = read(await memberRef(account.uid).get());
        if (member?.status !== "approved" || !(await userRef(account.uid).get()).exists) {
            fail("permission-denied", "לא ניתן להתחבר לחשבון הזה");
        }
        return {token: await tokenFor(account.uid)};
    }

    async function issue(input, uid, at) {
        if (!uid) fail("unauthenticated", "יש להתחבר כדי להפיק קוד");
        const amount = Number(input.amount);
        const units = cents(amount);
        if (!Number.isFinite(amount) || units < 1 || units > MAX_CHIPS * 100 || amount !== units / 100) {
            fail("invalid-argument", "הזינו סכום צ׳יפים תקין עם עד שתי ספרות אחרי הנקודה");
        }
        const code = randomBytes(12).toString("hex").toUpperCase();
        const expiresAt = at + CODE_LIFETIME;
        await db.runTransaction(async tx => {
            const issuer = read(await tx.get(memberRef(uid)));
            if (!mayIssue(issuer)) fail("permission-denied", "אין הרשאה להפיק קוד");
            if (!(cents(issuer.balance) >= units)) fail("failed-precondition", "אין מספיק צ׳יפים ביתרה");
            tx.create(privateRef("vouchers", hash(code)), {issuerUid: uid, units, createdAt: at, expiresAt});
        });
        return {code: code.match(/.{6}/g).join("-"), expiresAt};
    }

    async function redeem(input, signedInUid, at) {
        const code = typeof input.code === "string"
            ? input.code.normalize("NFKC").replace(/[\s\p{Dash_Punctuation}\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\u2212]+/gu, "").toUpperCase()
            : "";
        if (/^AG[A-Z0-9]{4}$/.test(code)) {
            fail("invalid-argument", "זה קוד הזמנה. למימוש צ׳יפים בקשו מהסוכן קוד צ׳יפים בן 24 תווים");
        }
        if (!/^[0-9A-F]{24}$/.test(code)) fail("invalid-argument", "הדביקו את קוד הצ׳יפים המלא בן 24 התווים שקיבלתם");
        const voucherRef = privateRef("vouchers", hash(code));
        const signup = signedInUid ? null : credentials(input);
        const voucher = read(await voucherRef.get());
        if (!voucher || (!voucher.usedBy && voucher.expiresAt <= at)) fail("not-found", "הקוד אינו תקף או שפג תוקפו");
        const account = signup ? read(await signup.ref.get()) : null;
        if (voucher.usedBy) {
            if (voucher.usedBy === signedInUid) return {amount: voucher.units / 100, alreadyRedeemed: true};
            fail("already-exists", "הקוד כבר מומש. אם זה החשבון שלכם, התחברו עם שם המשתמש והסיסמה");
        }
        if (account) fail("already-exists", "שם המשתמש תפוס. התחברו אליו או בחרו שם אחר");
        const registration = signup ? await prepareAccount(signup, at) : null;
        const uid = signedInUid || registration.uid;
        const logRef = db.collection("gameLog").doc();
        const result = await db.runTransaction(async tx => {
            const current = read(await tx.get(voucherRef));
            if (!current || current.expiresAt <= at) fail("not-found", "הקוד אינו תקף או שפג תוקפו");
            if (current.usedBy) {
                if (current.usedBy === signedInUid) return {amount: current.units / 100, alreadyRedeemed: true};
                fail("already-exists", "הקוד כבר מומש");
            }
            if (current.issuerUid === uid) fail("invalid-argument", "אפשר להעביר את הקוד לשחקן אחר");
            const issuerRef = memberRef(current.issuerUid);
            const recipientRef = memberRef(uid);
            const [issuerSnapshot, recipientSnapshot, accountSnapshot] = await Promise.all([
                tx.get(issuerRef), tx.get(recipientRef), signup && tx.get(signup.ref),
            ]);
            const issuer = read(issuerSnapshot);
            const member = read(recipientSnapshot);
            if (!mayIssue(issuer)) fail("failed-precondition", "מנפיק הקוד אינו מורשה כרגע");
            if (signedInUid && (member?.status !== "approved" || member.isBot)) {
                fail("permission-denied", "החשבון אינו יכול לקבל צ׳יפים");
            }
            if (signup && (accountSnapshot.exists || member)) fail("already-exists", "שם המשתמש תפוס");
            const agentUid = issuer.role === "agent" ? current.issuerUid : "";
            if (agentUid && member?.agentUid && member.agentUid !== agentUid) {
                fail("failed-precondition", "החשבון משויך לסוכן אחר");
            }
            const funding = cents(issuer.balance);
            if (!(funding >= current.units)) fail("failed-precondition", "אין מספיק צ׳יפים ביתרת מנפיק הקוד");
            const link = agentUid && !member?.agentUid ? {agentUid, agentPct: Number(issuer.agentSharePct) || 0} : {};
            const balance = (cents(member?.balance || 0) + current.units) / 100;
            const username = signup?.username || member?.username || "";
            tx.update(issuerRef, {balance: (funding - current.units) / 100});
            if (registration) {
                writeAccount(tx, registration, balance, link);
            } else {
                tx.update(recipientRef, {balance, ...link});
            }
            tx.update(voucherRef, {usedBy: uid, usedAt: at});
            tx.create(logRef, {uid, username, game: "cashier", clubId: SITE, profit: current.units / 100,
                rake: 0, tableId: "", by: current.issuerUid, at});
            return {amount: current.units / 100};
        });
        return registration ? {...result, token: registration.token} : result;
    }

    async function setPlayerSuspended(input, request) {
        const actor = request.auth?.uid;
        if (!actor) fail("unauthenticated", "צריך להתחבר");
        const email = request.auth.token?.email_verified === true ? String(request.auth.token.email || "").toLowerCase() : "";
        const club = read(await db.doc("clubs/main").get());
        const owners = ["aaci.yoni@gmail.com", "liorabrgel1991@gmail.com"];
        if (!owners.includes(email) && club?.ownerUid !== actor) fail("permission-denied", "נדרשת הרשאת בעלים");
        const target = input.targetUid;
        if (typeof target !== "string" || !target || target.length > 128 || target.includes("/") ||
            target === actor || target === club?.ownerUid || typeof input.suspended !== "boolean")
            fail("invalid-argument", "יש לבחור שחקן");
        const suspended = input.suspended;
        const member = memberRef(target);
        const control = privateRef("suspensions", target);
        const player = await auth.getUser(target);
        if (player.emailVerified && [...owners, "info.bagso@gmail.com"].includes(String(player.email).toLowerCase()))
            fail("permission-denied", "אין אפשרות להשהות בעלים");
        const operation = randomBytes(16).toString("hex");
        const desired = suspended ? "suspended" : "approved";
        const lock = await db.runTransaction(async tx => {
            const [membership, saved] = await Promise.all([tx.get(member), tx.get(control)]);
            const m = read(membership), state = read(saved);
            if (!m || m.mergedInto || m.isBot || !["player", undefined, null].includes(m.role) ||
                !["approved", "suspended"].includes(m.status)) fail("failed-precondition", "הפעולה זמינה לשחקן מאושר או מושהה בלבד");
            if (state?.until > now()) fail("aborted", "הפעולה כבר מתבצעת. נסו שוב בעוד רגע");
            if (player.disabled && !state?.managed) fail("failed-precondition", "החשבון חסום בנפרד");
            if (m.status === desired && player.disabled === suspended) return false;
            if (!suspended && !state?.managed) fail("failed-precondition", "אין השהיה שניתן להסיר");
            tx.set(control, {operation, until:now()+180000, managed:true});
            return true;
        });
        if (!lock) return {suspended};
        try {
            await auth.updateUser(target, {disabled:suspended});
            if (suspended) await auth.revokeRefreshTokens(target);
            await db.runTransaction(async tx => {
                const [saved, membership] = await Promise.all([tx.get(control), tx.get(member)]);
                if (read(saved)?.operation !== operation) fail("aborted", "הפעולה השתנתה");
                const current = read(membership);
                if (!current || current.mergedInto || !["approved","suspended"].includes(current.status))
                    fail("failed-precondition", "מצב השחקן השתנה. רעננו את הקופה");
                tx.update(member,{status:desired});
                tx.set(control,{managed:suspended, changedAt:now(), by:actor});
            });
        } catch (err) {
            await db.runTransaction(async tx => {
                if (read(await tx.get(control))?.operation === operation) tx.update(control,{until:0});
            });
            throw err;
        }
        return {suspended};
    }

    return async request => {
        const input = request.data || {};
        const uid = request.auth?.uid;
        const at = now();
        switch (input.op) {
            case "playerSuspension": return setPlayerSuspended(input, request);
            case "status":
                signingReady ??= tokenFor("guest_wallet_readiness").then(() => true).catch(() => {
                    signingReady = null;
                    return false;
                });
                return {available: await signingReady, signup: true, deviceGuest: true, guestNickname: true, playerSuspension: true};
            case "deviceGuest": return deviceGuest(input, request, at);
            case "guestNickname": return nameExistingGuest(input, uid);
            case "signup": return signup(input, request, at);
            case "issue": return issue(input, uid, at);
            case "redeem": return redeem(input, uid, at);
            case "login": return login(input, request, at);
            default: return fail("invalid-argument", "פעולה לא מוכרת");
        }
    };
}

module.exports = {createGuestWallet};
