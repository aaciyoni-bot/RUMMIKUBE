const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createGuestWallet} = require('../functions/guestWallet');

class HttpsError extends Error {
    constructor(code, message) {super(message);this.code = code;}
}

function store(initial) {
    const values = new Map(Object.entries(initial));
    const snapshot = key => ({exists:values.has(key), data:() => values.get(key)});
    const doc = path => ({path, get:async () => snapshot(path)});
    let nextLog = 0;
    let pending = Promise.resolve();
    return {
        values, doc, collection: path => ({doc:() => doc(path + '/' + (++nextLog))}),
        runTransaction(callback) {
            // Serialize conflicting transactions and apply writes only on success.
            const execution = pending.then(async () => {
                const writes = [];
                const tx = {
                    get: ref => ref.get(),
                    create: (ref, value) => {
                        assert.ok(!values.has(ref.path), 'document already exists');
                        writes.push(() => values.set(ref.path, value));
                    },
                    set: (ref, value) => writes.push(() => values.set(ref.path, value)),
                    update: (ref, change) => {
                        assert.ok(values.has(ref.path), 'document is missing');
                        writes.push(() => values.set(ref.path, {...values.get(ref.path), ...change}));
                    },
                };
                const result = await callback(tx);
                writes.forEach(fn => fn());
                return result;
            });
            pending = execution.catch(() => {});
            return execution;
        },
    };
}

test('agent code moves chips at most once and opens a returning account without a phone', async () => {
    const agent = {role:'agent', status:'approved', balance:100.25, agentSharePct:60};
    const db = store({
        'memberships/agent_main':agent,
        'memberships/player_main':{uid:'player', status:'approved', role:'player', balance:7},
        'memberships/other_main':{uid:'other', status:'approved', role:'player', balance:2},
    });
    let time = 1000;
    const call = createGuestWallet({db, auth:{createCustomToken:async uid => 'token:' + uid}, HttpsError, now:() => time});
    const request = (op, data = {}, uid) => call({auth:uid ? {uid} : undefined, data:{op, ...data}, rawRequest:{ip:'test'}});
    await assert.rejects(request('issue', {amount:25}, 'player'), {code:'permission-denied'});
    await assert.rejects(request('issue', {amount:0.001}, 'agent'), {code:'invalid-argument'});
    const {code} = await request('issue', {amount:25.25}, 'agent');
    assert.equal(db.values.get('memberships/agent_main').balance, 100.25);

    const results = await Promise.allSettled([
        request('redeem', {code}, 'player'),
        request('redeem', {code}, 'other'),
    ]);
    assert.equal(results.filter(item => item.status === 'fulfilled').length, 1);
    const winner = results[0].status === 'fulfilled' ? 'player' : 'other';
    const loser = winner === 'player' ? 'other' : 'player';
    assert.equal(db.values.get('memberships/agent_main').balance, 75);
    assert.equal(db.values.get('memberships/'+winner+'_main').agentUid, 'agent');
    assert.deepEqual(await request('redeem', {code}, winner), {amount:25.25, alreadyRedeemed:true});
    await assert.rejects(request('redeem', {code}, loser), {code:'already-exists'});
    assert.equal([...db.values.keys()].filter(key => key.startsWith('gameLog/')).length, 1);

    const expired = await request('issue', {amount:5}, 'agent');
    time = expired.expiresAt;
    await assert.rejects(request('redeem', {code:expired.code}, winner), {code:'not-found'});

    const guestCode = await request('issue', {amount:25}, 'agent');
    const credentials = {username:'שחקן_דמו', password:'long-test-password'};
    await assert.rejects(request('redeem', {...credentials, code:'AG7K2P'}), {
        code:'invalid-argument', message:/קוד הזמנה/,
    });
    const pasted = '\u200f' + guestCode.code.toLowerCase().replaceAll('-', '‑') + '\u2069';
    const registered = await request('redeem', {...credentials, code:pasted});
    const uid = registered.token.slice('token:'.length);
    assert.equal(db.values.get('users/'+uid).phone, undefined);
    assert.equal(db.values.get('users/'+uid).isGuest, true);
    assert.equal(db.values.get('memberships/'+uid+'_main').balance, 25);
    assert.equal(db.values.get('memberships/'+uid+'_main').agentPct, 60);
    const privateAccount = [...db.values.entries()].find(([key]) => key.startsWith('admin/guestAccess/accounts/'))[1];
    assert.equal(privateAccount.passwordHash.length, 64);
    assert.notEqual(privateAccount.passwordHash, credentials.password);
    await assert.rejects(request('redeem', {...credentials, code:guestCode.code}), {code:'already-exists'});
    await assert.rejects(request('login', {...credentials, password:'wrong-password'}), {code:'unauthenticated'});
    assert.deepEqual(await request('login', credentials), {token:registered.token});
    db.values.delete('memberships/'+uid+'_main');
    await assert.rejects(request('login', credentials), {code:'permission-denied'});
    assert.equal(db.values.get('memberships/agent_main').balance, 50);
});

test('same device reuses one zero-chip guest and adding sign-in preserves the player and wallet', async () => {
    const db = store({'memberships/agent_main':{role:'agent', status:'approved', balance:20}});
    const call = createGuestWallet({db, auth:{createCustomToken:async uid => 'token:' + uid}, HttpsError, now:() => 1000});
    const request = (op, data = {}, uid) => call({auth:uid ? {uid} : undefined, data:{op, ...data}, rawRequest:{ip:'test'}});
    assert.deepEqual(await request('status'), {available:true, signup:true, deviceGuest:true, guestNickname:true, playerSuspension:true});
    await assert.rejects(request('deviceGuest', {key:'public-player-id'}), {code:'invalid-argument'});

    const key = 'ab'.repeat(32);
    const [first, second] = await Promise.all([request('deviceGuest', {key}), request('deviceGuest', {key})]);
    assert.deepEqual(first, second);
    const uid = first.token.slice('token:'.length);
    const player = db.values.get('users/'+uid);
    assert.match(player.playerId, /^G-[0-9A-F]{12}$/);
    assert.equal(player.phone, undefined);
    assert.equal(player.deviceGuest, true);
    assert.equal(db.values.get('memberships/'+uid+'_main').balance, 0);
    assert.equal([...db.values.keys()].filter(path => path.startsWith('users/')).length, 1);

    const {code} = await request('issue', {amount:5}, 'agent');
    await request('redeem', {code}, uid);
    const details = {username:'returningGuest', password:'longer-test-password'};
    await assert.rejects(request('signup', details, 'agent'), {code:'failed-precondition'});
    assert.deepEqual(await request('signup', details, uid), {linked:true, username:details.username});
    assert.equal(db.values.get('users/'+uid).playerId, player.playerId);
    assert.equal(db.values.get('users/'+uid).deviceGuest, false);
    assert.equal(db.values.get('memberships/'+uid+'_main').balance, 5);
    assert.deepEqual(await request('login', details), first);
    await assert.rejects(request('deviceGuest', {key}), {code:'permission-denied'});
    await assert.rejects(request('signup', details), {code:'already-exists'});

    const newDetails = {username:'newGuest', password:'another-test-password'};
    const registered = await request('signup', {...newDetails, balance:1000});
    const otherUid = registered.token.slice('token:'.length);
    assert.equal(db.values.get('memberships/'+otherUid+'_main').balance, 0);
    assert.equal(db.values.get('users/'+otherUid).phone, undefined);
    assert.deepEqual(await request('login', newDetails), registered);
    assert.equal(db.values.get('memberships/agent_main').balance, 15);
});

test('a nickname creates one searchable guest and stays with the same ID after funding and adding login details', async () => {
    const db = store({'memberships/agent_main':{role:'agent', status:'approved', balance:30}});
    const call = createGuestWallet({db, auth:{createCustomToken:async uid => 'token:' + uid}, HttpsError, now:() => 1000});
    const request = (op, data = {}, uid) => call({auth:uid ? {uid} : undefined, data:{op, ...data}, rawRequest:{ip:'test'}});
    const key = 'ab'.repeat(32);
    const entry = {key, chooseNickname:true};
    assert.deepEqual(await request('deviceGuest', entry), {needsNickname:true});
    assert.equal([...db.values.keys()].filter(path => path.startsWith('users/')).length, 0);
    await assert.rejects(request('deviceGuest', {...entry, nickname:'<x>'}), {code:'invalid-argument'});
    const session = await request('deviceGuest', {...entry, nickname:'  ג׳וני   7  '});
    const uid = session.token.slice('token:'.length);
    const player = db.values.get('users/'+uid);
    const account = () => db.values.get('memberships/'+uid+'_main');
    assert.equal(player.username, 'ג׳וני 7');
    assert.equal(account().username, player.username);
    assert.equal(account().playerId, player.playerId);
    assert.equal(account().balance, 0);
    assert.deepEqual(await request('deviceGuest', entry), session);
    assert.deepEqual(await request('deviceGuest', {...entry, nickname:'שינוי חוזר'}), session);
    assert.equal(account().username, player.username);

    const {code} = await request('issue', {amount:7}, 'agent');
    await request('redeem', {code}, uid);
    assert.equal(account().agentUid, 'agent');
    assert.equal(account().balance, 7);
    const details = {username:'johnny7', password:'another-test-password'};
    assert.deepEqual(await request('signup', details, uid), {linked:true, username:player.username});
    assert.deepEqual(await request('login', details), session);
    assert.equal(account().username, player.username);
    assert.equal(account().playerId, player.playerId);
    assert.equal(account().agentUid, 'agent');
    assert.equal(account().balance, 7);

    const legacyEntry = {key:'cd'.repeat(32)};
    const legacy = await request('deviceGuest', legacyEntry);
    const existingUid = legacy.token.slice('token:'.length);
    const oldPlayer = db.values.get('users/'+existingUid);
    assert.deepEqual(await request('deviceGuest', {...legacyEntry, chooseNickname:true}), {needsNickname:true});
    await assert.rejects(request('guestNickname', {nickname:'אורחת'}), {code:'unauthenticated'});
    await assert.rejects(request('guestNickname', {nickname:'אורחת'}, 'agent'), {code:'permission-denied'});
    assert.deepEqual(await request('guestNickname', {nickname:'אורחת'}, existingUid), {username:'אורחת'});
    assert.equal(db.values.get('memberships/'+existingUid+'_main').username, 'אורחת');
    assert.equal(db.values.get('users/'+existingUid).playerId, oldPlayer.playerId);
    assert.deepEqual(await request('deviceGuest', {...legacyEntry, chooseNickname:true}), legacy);
});

test('owners can suspend and resume one player without changing the wallet or a separate ban', async () => {
    const db = store({'clubs/main':{ownerUid:'owner'},'memberships/p_main':{role:'player',status:'approved',balance:300}});
    let disabled=false, revocations=0;
    const service=createGuestWallet({db,HttpsError,auth:{
        getUser:async()=>({disabled}),updateUser:async(_,change)=>{disabled=change.disabled;},
        revokeRefreshTokens:async()=>{revocations++;},
    }});
    const perform=(uid,suspended,targetUid='p')=>service({auth:{uid,token:{}},data:{op:'playerSuspension',targetUid,suspended}});
    await assert.rejects(perform('visitor',true),{code:'permission-denied'});
    await assert.rejects(perform('owner',true,'owner'),{code:'invalid-argument'});
    await perform('owner',true);
    assert.equal(disabled,true);
    assert.deepEqual(db.values.get('memberships/p_main'),{role:'player',status:'suspended',balance:300});
    await perform('owner',true);assert.equal(revocations,1);
    await perform('owner',false);assert.equal(disabled,false);
    assert.equal(db.values.get('memberships/p_main').status,'approved');
    disabled=true;
    await assert.rejects(perform('owner',false),{code:'failed-precondition'});
});
