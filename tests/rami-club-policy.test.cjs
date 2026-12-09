"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Brain = require("../functions/ramiBrain");
const Engine = require("../functions/ramiEngine");
const Clock = require("../functions/tableClock");
const Policy = require("../functions/ramiFullInfo");
const Terms = require("../functions/clubTerms");

function nearFinish(rack, pile) {
    const deck = Engine.newDeck();
    function take(face) {
        const [color, val] = face.split(":").map(Number);
        const at = deck.findIndex(t => t.color === Brain.COLORS[color] && t.val === val);
        assert.ok(at >= 0);
        return deck.splice(at, 1)[0];
    }
    const cards = rack.split(" ").map(take);
    const discard = pile.split(" ").map(take);
    return {phase:"playing", currentTurn:"a", turnPhase:"discard", drawnThisTurn:true,
        deck, discard, players:{a:{cards,isBot:true},b:{cards:[],isBot:true}}};
}
for (const [rack, pile, outs] of [
    ["1:10 0:7 2:10 0:3 2:12 0:8 0:5 1:1 0:2 2:11 0:6 1:9 3:9 1:11 1:12","0:11 3:3 2:3 3:5",6],
    ["0:9 2:5 2:6 3:3 0:6 0:7 0:10 1:7 3:12 1:9 1:4 0:8 2:7 1:5 1:6","3:13 1:9 3:8 3:5",4],
]) {
    test("preserves " + outs + " winning next draws in a near-finish regression", () => {
        const t = nearFinish(rack,pile);
        const hand = t.players.a.cards;
        const move = Policy.chooseMove(t);
        const remaining = hand.filter(x => x.id !== move.drop.id);
        assert.equal(t.deck.filter(x => Brain.goOutTile(remaining.concat(x))).length, outs);
        assert.equal(move.outs, outs);
    });
}
test("uses a winning stock draw and the engine keeps all physical stones", () => {
    const t = nearFinish("0:1 0:2 0:3 1:4 1:5 1:6 1:7 2:8 2:9 2:10 3:2 3:3 3:4 0:13","0:10");
    const index = t.deck.findIndex(x => x.color === Brain.COLORS[3] && x.val === 5);
    t.deck.push(t.deck.splice(index,1)[0]);
    t.turnPhase="draw"; t.drawnThisTurn=false;
    const {state,plays} = Clock.planClosedTurn(t,t.players.a.cards,0,true);
    assert.equal(state.winner,"a"); assert.equal(plays.source,"deck");
    assert.equal(new Set([...state.deck,...state.discard,...state.players.a.cards].map(x=>x.id)).size,106);
});
test("policy only applies at ordinary main-club tables with every mixed lineup of two to four seats", () => {
    const t = {type:"rami",clubId:"main",currentTurn:"a",players:{a:{isBot:true},b:{isBot:true},c:{isBot:true},d:{isBot:false}}};
    for (let count=1;count<=3;count++) for (let humans=1;count+humans<=4;humans++) {
        const players = Object.fromEntries(Array.from({length:count+humans},(_,i)=>[String(i),{isBot:i<count}]));
        assert.deepEqual(Policy.matchup({...t,players}),{count,humans});
        assert.ok(Policy.isClubGame({...t,players,currentTurn:"0"}));
        assert.equal(Policy.isClubGame({...t,players,currentTurn:String(count)}),false);
    }
    for (const change of [{type:"rummikub"},{tournamentId:"x"},{clubId:"other"},{currentTurn:"d"},{players:{a:{isBot:true},b:{isBot:true}}},{players:{a:{},b:{}}}])
        assert.ok(!Policy.isClubGame({...t,...change}));
});
test("receipt belongs to the authenticated account and exact version; policy also requires an enabled switch", async () => {
    const data = new Map(), db = {doc:path=>({path,get:()=>read({path})}), runTransaction:fn=>fn(tx)};
    const read = ref => ({exists:data.has(ref.path),data:()=>data.get(ref.path)});
    const tx = {get:read,create(ref,value){assert.ok(!data.has(ref.path));data.set(ref.path,value)}};
    const handler = Terms.createTermsHandler(db,Error);
    const request = (action,extra={}) => ({auth:{uid:"human"},data:{version:Terms.VERSION,action,...extra}});
    await assert.rejects(handler(request("accept",{accepted:false})));
    await assert.rejects(handler(request("accept",{accepted:true,version:"old"})));
    await assert.rejects(handler({data:{action:"accept",accepted:true}}));
    const req = request("accept",{accepted:true,uid:"someone-else"});
    await handler(req); await handler(req);
    assert.equal(data.size,1);
    const seats = {human:{isBot:false},software:{isBot:true}};
    data.set("admin/ramiBotPolicy",{enabled:false});
    assert.equal(await Terms.allHumansAccepted(db,tx,seats),false);
    data.set("admin/ramiBotPolicy",{enabled:true});
    assert.equal(await Terms.allHumansAccepted(db,tx,seats),true);
    assert.equal(await Terms.allHumansAccepted(db,tx,{...seats,another:{}}),false);
});

test("an owner can raise or lower the target and a deal keeps its initial difficulty", async () => {
    const policy = require("../functions/ramiDifficulty");
    const docs = new Map();
    const db = {doc:path=>({path, get:async()=>({data:()=>docs.get(path)}), set:async v=>docs.set(path,{...docs.get(path),...v})})};
    const tx = {get:ref=>ref.get(),set:(ref,v)=>docs.set(ref.path,v)};
    const call = (uid,action,target) => policy.manage(db,{auth:{uid},data:{action,target}},Error,auth=>auth.uid==="owner");
    assert.equal((await call("owner","getTarget")).target,80);
    await assert.rejects(call("player","setTarget",100));
    for (const target of [-1,101,"90",2.5]) await assert.rejects(call("owner","setTarget",target));
    assert.equal((await call("owner","setTarget",100)).target,100);
    const hand = await policy.pick(db,tx,"table","first");
    assert.equal(hand.level,"advanced");
    policy.remember(db,tx,"table",hand);
    await call("owner","setTarget",0);
    assert.equal((await policy.pick(db,tx,"table","first")).level,"advanced");
    for (const target of [0, 25, 70, 90, 99, 100]) {
        await call("owner","setTarget",target);
        const next = await policy.pick(db,tx,"table","second");
        assert.equal(next.level,"advanced");
        assert.equal(next.target,target);
    }
    docs.set("tables/table/server/clubPolicy",{deckKey:"old",target:70,level:"basic"});
    assert.equal((await policy.pick(db,tx,"table","old")).level,"advanced");
});
test("the owner's breakdown preserves previous three-bot results and keeps smaller tables independent", async () => {
    const policy = require("../functions/ramiDifficulty");
    const data = {targetPct:99, advancedGames:6, advancedWins:4,
        byBotCount:{1:{advancedGames:3,advancedWins:2,unplayedGames:1},2:{basicGames:2,basicWins:1}}};
    const db = {doc:() => ({get:async () => ({data:()=>data})})};
    const result = await policy.manage(db,{auth:{},data:{action:"getTarget"}},Error,()=>true);
    assert.deepEqual(result.groups,[{count:1,played:4,wins:2},{count:2,played:2,wins:1},{count:3,played:6,wins:4}]);
});
test("multi-human results stay with the original matchup through selection, reporting and settlement", async () => {
    const policy = require("../functions/ramiDifficulty");
    const config = {targetPct:99, byBotCount:{1:{advancedGames:9}},byMatchup:{"1v3":{advancedGames:8,advancedWins:4},"2v2":{basicGames:5,basicWins:2}}};
    const db = {doc:path => ({path,get:async()=>({data:()=>config})})};
    const tx = {get:async ref=>({data:()=>ref.path.startsWith("admin/") ? config : undefined})};
    const result = await policy.manage(db,{auth:{},data:{action:"getTarget"}},Error,()=>true);
    assert.equal(result.matchups.length,6);
    for (const [count,humans,played,wins] of [[1,1,9,0],[1,2,0,0],[1,3,8,4],[2,2,5,2]]) {
        assert.deepEqual(result.matchups.find(g=>g.count===count && g.humans===humans),{count,humans,played,wins});
    }
    for (const [count,humans] of [[1,2],[1,3],[2,2]]) {
        const deal = await policy.pick(db,tx,"table","deck",{count,humans});
        assert.deepEqual(deal,{deckKey:"deck",target:99,level:"advanced",count,humans});
        for (const won of [true,false]) {
            let patch;
            policy.recordResult(db,{set(ref,value,opts){assert.equal(ref.path,"admin/ramiBotPolicy");assert.equal(opts.merge,true);patch=value;}},deal,won);
            const update = patch.byMatchup[count+"v"+humans];
            assert.ok(update.advancedGames);
            assert.equal(!!update.advancedWins,won);
        }
    }
});

test("at every configured strength the bot leaves a covered winning tile out of reach", () => {
    const table = nearFinish("0:1 0:2 0:3 1:4 1:5 1:6 1:7 2:8 2:9 2:10 3:2 3:3 3:4 0:13","1:12");
    table.players.b = {cards:table.players.a.cards, isBot:false};
    function drawFace(color, value) {
        const index = table.deck.findIndex(t => t.color === Brain.COLORS[color] && t.val === value);
        assert.ok(index >= 0);
        return table.deck.splice(index, 1)[0];
    }
    const winning = drawFace(3,5), cover = drawFace(2,13);
    const faces = [[0,2],[1,7],[2,5],[3,10],[0,11],[1,3],[2,4],[3,9],[0,8],[1,12],[2,10],[3,2],[0,6],[1,1]];
    table.players.a.cards = faces.map(([color,value])=>drawFace(color,value));
    table.deck.push(winning,cover);
    table.turnPhase = "draw";
    assert.ok(Brain.goOutTile([...table.players.b.cards,winning]));
    assert.equal(Brain.goOutTile([...table.players.b.cards,cover]),null);
    for (const target of [0,70,90,99,100]) {
        const {plays} = Clock.planClosedTurn(table,table.players.a.cards,0,{level:"advanced",target});
        assert.equal(plays.source,"discard");
        assert.equal(Brain.goOutTile([...table.players.b.cards,plays.dropped]),null);
    }
});
