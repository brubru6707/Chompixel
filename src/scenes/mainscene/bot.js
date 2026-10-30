// Autoplay bot: drives the real player entity through the real input surface
// (fake key/pointer state, not a shortcut API), so every kill/chop/plank
// still goes through the same physics-overlap collision handlers a human
// triggers — nothing here bypasses the actual game rules. Merged onto
// MainScene.prototype. 2D-only (matches the DOOM-mode gap elsewhere).
const BOT_ENGAGE_RADIUS = 600;      // stop chasing threats farther than this
const BOT_CLUSTER_RADIUS = 240;     // "nearby" radius for swarm counting
const BOT_SWARM_THRESHOLD = 2;      // this many zombies nearby -> wall off (planks are cheap insurance)
const BOT_MELEE_STOP = 90;          // stop closing once this close (axe reach)
const BOT_AXEGUN_STOP = 320;        // engage range for the ranged tool
const BOT_DECISION_MS = 150;        // how often the bot re-plans (movement itself is still per-frame)
const BOT_RETREAT_MS = 900;         // how long it backs off after walling
const BOT_BOMB_AVOID_RADIUS = 130;  // steer clear of a known bomb within this range
const BOT_FIRE_PLANK_COOLDOWN_MS = 2500; // don't burn planks faster than this on the same fire zombie

export default {
    enableBotMode() {
        if (this._botMode) return;
        this._botMode = true;
        this.playerMoved = true;
        try { localStorage.setItem('botMode', '1'); } catch (e) {}
        this._updateBotBtn();
        this.showToast('BOT MODE ON', 1400);
    },

    disableBotMode() {
        if (!this._botMode) return;
        this._botMode = false;
        this.cursors.left.isDown = this.cursors.right.isDown = false;
        this.cursors.up.isDown = this.cursors.down.isDown = false;
        this.wasd.A.isDown = this.wasd.D.isDown = this.wasd.W.isDown = this.wasd.S.isDown = false;
        this.actionHeld = false;
        this._botPath = null;
        try { localStorage.setItem('botMode', '0'); } catch (e) {}
        this._updateBotBtn();
        this.showToast('BOT MODE OFF', 1200);
    },

    toggleBotMode() {
        if (this._botMode) this.disableBotMode();
        else this.enableBotMode();
    },

    _updateBotBtn() {
        if (this._botBtn) this._botBtn.classList.toggle('on', this._botMode);
    },

    // Called once per frame from update() when _botMode is on.
    _updateBot() {
        if (this.is3D) return; // v1: 2D only
        const now = this.time.now;
        if (now - (this._botDecisionAt || 0) > BOT_DECISION_MS) {
            this._botDecisionAt = now;
            this._botDecide(now);
        }
        this._botApplyInput();
    },

    // Nearest active threat + how many zombies are clustered around the
    // player (used both for the swarm/plank check and for weapon choice).
    _botScanThreats() {
        const px = this.player.x, py = this.player.y;
        let nearest = null, nearestDist = Infinity;
        let clusterCount = 0;

        for (const z of this.zombies) {
            if (!z || !z.active) continue;
            const d = Phaser.Math.Distance.Between(px, py, z.x, z.y);
            if (d < BOT_CLUSTER_RADIUS) clusterCount++;
            if (d < nearestDist) { nearestDist = d; nearest = z; }
        }
        if (this.cowboy && this.cowboy.active) {
            const d = Phaser.Math.Distance.Between(px, py, this.cowboy.x, this.cowboy.y);
            if (d < nearestDist) { nearestDist = d; nearest = this.cowboy; }
        }
        if (this.cowgirl && this.cowgirl.active) {
            const d = Phaser.Math.Distance.Between(px, py, this.cowgirl.x, this.cowgirl.y);
            if (d < nearestDist) { nearestDist = d; nearest = this.cowgirl; }
        }
        return { nearest, nearestDist, clusterCount };
    },

    _botNearestTree() {
        if (!this.trees) return null;
        const px = this.player.x, py = this.player.y;
        let best = null, bestDist = Infinity;
        for (const t of this.trees.getChildren()) {
            if (!t.active) continue;
            const d = Phaser.Math.Distance.Between(px, py, t.x, t.y);
            if (d < bestDist) { bestDist = d; best = t; }
        }
        return best;
    },

    // Bombs are "hidden" only from the zombie/cowboy AI (see cowboy.js/
    // zombies.js — that's a deliberate existing mechanic, don't touch it).
    // They're a real rendered sprite the bot can see just like a tree, so
    // there's no reason for it to eat a full heart + knockback walking over
    // one. Not part of the shared nav grid (that'd change zombie/cowboy
    // pathing too, which we don't want) — handled instead as a hard reflex
    // in _botDecide, same tier/pattern as the bullet dodge below. A soft
    // nudge blended into whatever direction the bot was already steering
    // isn't reliable here: movement is 4 boolean keys, not an analog
    // vector, so a small bias often isn't enough to flip a key's threshold
    // and actually change the walked path — an outright override is.
    _botNearestBomb(px, py, radius) {
        if (!this.bombs) return null;
        let best = null, bestDist = Infinity;
        for (const b of this.bombs.getChildren()) {
            if (!b.active) continue;
            const d = Phaser.Math.Distance.Between(px, py, b.x, b.y);
            if (d < radius && d < bestDist) { bestDist = d; best = b; }
        }
        return best;
    },

    _botNearestHeart() {
        if (!this.heartPickups) return null;
        const px = this.player.x, py = this.player.y;
        let best = null, bestDist = Infinity;
        for (const h of this.heartPickups.getChildren()) {
            if (!h.active) continue;
            const d = Phaser.Math.Distance.Between(px, py, h.x, h.y);
            if (d < bestDist) { bestDist = d; best = h; }
        }
        return best;
    },

    // True if a tree sits on the straight line between the two points —
    // mirrors _lineBlockedByPlank's rectangle-intersection test in tools.js,
    // just against the tree group instead of planks. Used both to keep the
    // bot from plinking the axe gun into bark and (via _findPath, which
    // already blocks the nav grid on tree bounds) to route it around them.
    _botLineBlockedByTree(x1, y1, x2, y2) {
        if (!this.trees) return false;
        const line = new Phaser.Geom.Line(x1, y1, x2, y2);
        for (const t of this.trees.getChildren()) {
            if (t.active && Phaser.Geom.Intersects.LineToRectangle(line, t.getBounds())) return true;
        }
        return false;
    },

    // Reflex check: is any live bullet on course to pass within dodge range
    // of the player in the next ~0.6s? Projects the player's position onto
    // the bullet's velocity line to find the time/point of closest approach
    // (same trick as a ray-vs-point closest-distance test).
    _botIncomingBullet() {
        if (!this.bulletGroup) return null;
        const px = this.player.x, py = this.player.y;
        for (const b of this.bulletGroup.getChildren()) {
            if (!b.active) continue;
            const vx = b.body.velocity.x, vy = b.body.velocity.y;
            const speed2 = vx * vx + vy * vy;
            if (speed2 < 1) continue;
            const t = ((px - b.x) * vx + (py - b.y) * vy) / speed2;
            if (t < 0 || t > 0.6) continue; // already past, or too far out to matter yet
            const closestX = b.x + vx * t, closestY = b.y + vy * t;
            if (Phaser.Math.Distance.Between(px, py, closestX, closestY) < 55) return { vx, vy };
        }
        return null;
    },

    _botDecide(now) {
        // Cleared every tick, only re-set below (fire-zombie-too-close
        // case) — stale state here would otherwise persist through ticks
        // that return early (dodge reflexes, mid-retreat) with nothing to
        // clear it.
        this._botKiteTarget = null;

        if (now < (this._botRetreatUntil || 0)) {
            // Mid-retreat after walling off a swarm — just keep backing away
            // from wherever the wall went up; re-plan once it expires.
            return;
        }

        // Dodge reflex takes priority over everything else this tick: strafe
        // perpendicular to whatever's about to hit us, then resume planning
        // next decision (BOT_DECISION_MS later — cowboy shots are seconds
        // apart, so this doesn't fight with normal movement for long).
        const incoming = this._botIncomingBullet();
        if (incoming) {
            const len = Math.hypot(incoming.vx, incoming.vy) || 1;
            const px = -incoming.vy / len, py = incoming.vx / len;
            this._botTarget = { x: this.player.x + px * 140, y: this.player.y + py * 140 };
            this._botStopDist = 0;
            this._botPath = null;
            return;
        }

        // Same tier as the bullet dodge: a bomb this close is an immediate
        // physical hazard (a full heart + knockback), so it overrides
        // whatever else was happening this tick — walk straight away from
        // it until clear, then resume.
        const dangerBomb = this._botNearestBomb(this.player.x, this.player.y, BOT_BOMB_AVOID_RADIUS);
        if (dangerBomb) {
            const bdx = this.player.x - dangerBomb.x, bdy = this.player.y - dangerBomb.y;
            const blen = Math.hypot(bdx, bdy) || 1;
            this._botTarget = { x: this.player.x + (bdx / blen) * 160, y: this.player.y + (bdy / blen) * 160 };
            this._botStopDist = 0;
            this._botPath = null;
            return;
        }

        const { nearest, nearestDist, clusterCount } = this._botScanThreats();

        // Overwhelmed: face the swarm, drop a plank wall, then back off for
        // a beat instead of walking straight back into it.
        if (clusterCount >= BOT_SWARM_THRESHOLD && this.planks > 0 && nearest) {
            const dx = nearest.x - this.player.x, dy = nearest.y - this.player.y;
            this.lastDirection = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
            this._placePlank();
            this._botRetreatFrom = { x: nearest.x, y: nearest.y };
            this._botRetreatUntil = now + BOT_RETREAT_MS;
            this._botTarget = null;
            return;
        }

        // Health preservation outranks racking up kills: any time we're not
        // at full health and a heart pickup exists, go get it — worth
        // interrupting whatever fight is in progress rather than trading
        // hits at less than full health when free healing is sitting on
        // the field.
        const heart = (this.health < this.maxHealth) ? this._botNearestHeart() : null;

        if (heart) {
            this._botTarget = { x: heart.x, y: heart.y };
            this._botTool = this._botTool || 'axe';
            this._botStopDist = 20;
        } else if (nearest && nearestDist < BOT_ENGAGE_RADIUS) {
            this._botTarget = { x: nearest.x, y: nearest.y };
            const isFireZombie = nearest !== this.cowboy && nearest !== this.cowgirl && !!nearest._fire;
            if (isFireZombie) {
                // Never melee a fire zombie, no matter how close it gets —
                // its damage cone reaches 260px (zombies.js), well past
                // melee range, so closing to axe range means eating a
                // face-full of fire before the swing ever lands. Gun it
                // down from outside the cone, unconditionally.
                this._botTool = 'axegun';
                this._botStopDist = BOT_AXEGUN_STOP;
                if (nearestDist < BOT_AXEGUN_STOP) {
                    // It's closer than our own hold distance — fire zombies
                    // chase like any other zombie, so "stop approaching"
                    // alone doesn't keep us out of the cone once IT closes
                    // the gap. Actively back away while still aiming/firing
                    // at it (see the kite-target handling in
                    // _botApplyInput), and drop a plank in its face on the
                    // way out if we have one — a planted plank blocks the
                    // fire breath outright (_lineBlockedByPlank in
                    // zombies.js), same as it blocks a bullet.
                    // away = player-to-zombie reversed (retreat direction);
                    // toward = player-to-zombie (plank-facing direction, so
                    // it lands between us and the cone).
                    const towardX = nearest.x - this.player.x, towardY = nearest.y - this.player.y;
                    const alen = Math.hypot(towardX, towardY) || 1;
                    this._botKiteTarget = { x: this.player.x - (towardX / alen) * 200, y: this.player.y - (towardY / alen) * 200 };
                    if (this.planks > 0 && now - (this._botLastFirePlankAt || 0) > BOT_FIRE_PLANK_COOLDOWN_MS) {
                        this.lastDirection = Math.abs(towardX) > Math.abs(towardY) ? (towardX > 0 ? 'right' : 'left') : (towardY > 0 ? 'down' : 'up');
                        this._placePlank();
                        this._botLastFirePlankAt = now;
                    }
                }
            } else {
                // Range-based, re-decided every tick: anything already
                // adjacent (within melee reach) gets the axe — flat 2 dmg
                // one-shots a regular zombie (2 hp) vs. the axe gun's
                // 0.3/pellet, so melee is the harder-hitting finisher once
                // we're already there. Anything still farther out gets the
                // gun — closing the gap in silence was wasting the entire
                // approach, and it's the only safe option against a ranged
                // duelist punishing getting close. Because this is
                // re-evaluated every ~150ms from current positions (not
                // decided once and stuck), the moment a dash puts distance
                // between us and a threat, the very next tick picks the gun
                // back up instead of just running with no follow-up —
                // kiting IS the gun's whole use case.
                const losBlocked = this._botLineBlockedByTree(this.player.x, this.player.y, nearest.x, nearest.y);
                if (nearestDist > BOT_MELEE_STOP && !losBlocked) {
                    this._botTool = 'axegun';
                    this._botStopDist = BOT_AXEGUN_STOP;
                } else {
                    this._botTool = 'axe';
                    this._botStopDist = BOT_MELEE_STOP;
                }
            }
        } else {
            // heart is always null here — the top-level `if (heart)` above
            // already claims that case, full health or not.
            this._botStopDist = 0;
            const lowOnPlanks = this.planks < 3;
            const tree = lowOnPlanks ? this._botNearestTree() : null;
            if (tree) {
                this._botTarget = { x: tree.x, y: tree.y };
                this._botTool = 'axe';
                this._botStopDist = 50;
            } else if (!this._botTarget || Phaser.Math.Distance.Between(this.player.x, this.player.y, this._botTarget.x, this._botTarget.y) < 40) {
                this._botTarget = { x: Phaser.Math.Between(120, 1880), y: Phaser.Math.Between(120, 1880) };
            }
        }
        // Anything set as the movement target above that ISN'T the live
        // `nearest` threat itself (a heart, a tree, a wander point) is a
        // travel destination, not a fight — used below to let dash speed up
        // ordinary movement without turning it into "ram the nearest zombie".
        const targetIsThreat = !heart && !!nearest && nearestDist < BOT_ENGAGE_RADIUS;

        // Route through the shared A* nav grid (same one zombies/the cowboy
        // use) instead of beelining straight at the target — this is what
        // keeps the bot from walking straight into a tree the way a raw
        // dx/dy chase would. Waypoints only get consumed once we're far
        // enough out that going around actually matters (see
        // _botApplyInput); repathing is staggered like the zombies/cowboy so
        // this isn't a full grid search every single 150ms decision tick.
        if (this._botTarget) {
            if (this._navDirty) this._buildNavGrid();
            if (now >= (this._botNextRepath || 0)) {
                this._botPath = this._findPath(this.player.x, this.player.y, this._botTarget.x, this._botTarget.y);
                this._botNextRepath = now + 400 + Math.random() * 250;
            }
        } else {
            this._botPath = null;
        }

        // Dash: the shield only knocks back/damages what's in a narrow
        // forward cone (see dash.js) — it is NOT general damage immunity,
        // so dashing INTO a target still means eating normal contact damage
        // from anything nearby that isn't lined up in that cone (a cluster,
        // or just bad angle). Keep the toward-dash rare and purposeful: only
        // to close on a lone duelist (cowboy/cowgirl — the ones actually
        // gating the milestones) at full health with nothing else around,
        // never at a zombie or into a cluster. The away-dash is the
        // workhorse — bailing out of danger, not charging into it — and
        // fires any time we're not at full health with a threat closing in,
        // matching the same avoid-and-heal priority as the heart-seeking
        // above. Outside of combat entirely (heading to a heart, a tree to
        // forage, or just wandering) there's no risk to weigh against it, so
        // dash liberally there too just to cover ground faster — this is
        // where most of a bot's playtime actually goes.
        if (now >= this._dashCooldownUntil && now >= this._lassoedUntil) {
            const isDuelist = nearest === this.cowboy || nearest === this.cowgirl;
            const towardTarget = isDuelist && clusterCount === 0 && nearestDist < 500 && this.health >= this.maxHealth;
            const away = nearest && this.health < this.maxHealth && nearestDist < 260;
            if (towardTarget || away) {
                const dx = nearest.x - this.player.x, dy = nearest.y - this.player.y;
                let dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
                if (away) dir = { left: 'right', right: 'left', up: 'down', down: 'up' }[dir];
                this._startDash(dir);
            } else if (!targetIsThreat && !this._botKiteTarget && this._botTarget) {
                const travelDist = Phaser.Math.Distance.Between(this.player.x, this.player.y, this._botTarget.x, this._botTarget.y);
                if (travelDist > 150) {
                    const dx = this._botTarget.x - this.player.x, dy = this._botTarget.y - this.player.y;
                    const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
                    this._startDash(dir);
                }
            }
        }
    },

    _botApplyInput() {
        const now = this.time.now;
        let target = this._botTarget;
        let stopDist = this._botStopDist || 0;
        let usePath = true;

        if (now < (this._botRetreatUntil || 0) && this._botRetreatFrom) {
            // Retreat: aim at the mirror image of the threat through the
            // player so movement heads straight away from it. A straight
            // line off is exactly what we want here (running from a swarm,
            // not routing anywhere in particular), so skip pathfinding.
            const rx = this.player.x + (this.player.x - this._botRetreatFrom.x);
            const ry = this.player.y + (this.player.y - this._botRetreatFrom.y);
            target = { x: rx, y: ry };
            stopDist = 0;
            usePath = false;
        }

        if (!target) {
            this.cursors.left.isDown = this.cursors.right.isDown = false;
            this.cursors.up.isDown = this.cursors.down.isDown = false;
            this.wasd.A.isDown = this.wasd.D.isDown = this.wasd.W.isDown = this.wasd.S.isDown = false;
            this.actionHeld = false;
            return;
        }

        const dist = Phaser.Math.Distance.Between(this.player.x, this.player.y, target.x, target.y);

        // Steer toward the next A* waypoint while there's real distance to
        // cover (this is what routes around a tree instead of walking into
        // it); once close, head straight at the actual target the same way
        // zombies/the cowboy do their final approach — waypoint-hopping this
        // close just causes jitter for no benefit.
        let moveTarget = target;
        if (this._botKiteTarget) {
            // Backing away from a fire zombie that's closed inside our hold
            // distance while still aiming/firing at it (set in _botDecide)
            // — walk toward the escape point, but target/dist below stay on
            // the real zombie for aim and the canFire range check.
            moveTarget = this._botKiteTarget;
        } else if (usePath && dist > 90 && this._botPath && this._botPath.length) {
            while (this._botPath.length && Phaser.Math.Distance.Between(this.player.x, this.player.y, this._botPath[0].x, this._botPath[0].y) < 30) {
                this._botPath.shift();
            }
            if (this._botPath.length) moveTarget = { x: this._botPath[0].x, y: this._botPath[0].y };
        }

        const dx = moveTarget.x - this.player.x, dy = moveTarget.y - this.player.y;
        const dead = 14;
        const closing = this._botKiteTarget ? true : dist > stopDist;

        this.cursors.left.isDown = this.wasd.A.isDown = closing && dx < -dead;
        this.cursors.right.isDown = this.wasd.D.isDown = closing && dx > dead;
        this.cursors.up.isDown = this.wasd.W.isDown = closing && dy < -dead;
        this.cursors.down.isDown = this.wasd.S.isDown = closing && dy > dead;

        // Precise aim for the axe swing / axe gun always points at the real
        // target (the enemy), not the waypoint we're currently walking
        // toward — same code path a mouse player uses (_aimAngle reads the
        // active pointer's world position).
        if (!this.isTouch()) {
            this.input.activePointer.worldX = target.x;
            this.input.activePointer.worldY = target.y;
        }

        if (this._botTool && this.tool !== this._botTool) this.setTool(this._botTool);

        const engageRange = this._botTool === 'axegun' ? BOT_AXEGUN_STOP : BOT_MELEE_STOP + 40;
        let canFire = !!this._botTarget && dist < engageRange;
        // Live re-check: LOS was clear when this target/tool was picked up
        // to BOT_DECISION_MS ago, but a duelist keeps moving — don't hold
        // the trigger on the axe gun if a tree has since stepped into the
        // shot (it'd just pop against the bark, same bug as before).
        if (canFire && this._botTool === 'axegun' && this._botLineBlockedByTree(this.player.x, this.player.y, target.x, target.y)) {
            canFire = false;
        }
        this.actionHeld = canFire;
    },
};
