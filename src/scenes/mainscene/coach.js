// First-run coach: teaches by doing instead of a wall of text. Replaces the
// auto-opened "How to play" card (still reachable from the gear menu).
//   move  → a tip floats over the player until they first move
//   chop  → a bouncing arrow leads to the computer; the tip flips to
//           "hold F / CHOP" once they're in range
//   back  → (sub-page is open; its BACK button is self-explanatory)
//   3d    → arrow at the 2D/3D button, auto-skips after a few seconds
// Finishing (or tapping "skip") is remembered per browser in localStorage.
// Merged onto MainScene.prototype like the other mixins.

const COACH_KEY = 'coachDone';

export default {
    _buildCoach() {
        let done = false;
        try { done = !!localStorage.getItem(COACH_KEY); } catch (e) {}
        if (done) { this._coachStep = 'done'; return; }

        const tip = document.createElement('div');
        tip.id = 'coach-tip';
        const text = document.createElement('span');
        text.className = 'coach-text';
        const skip = document.createElement('button');
        skip.className = 'coach-skip';
        skip.type = 'button';
        skip.addEventListener('click', (e) => { e.stopPropagation(); this._finishCoach(false); });
        tip.appendChild(text);
        tip.appendChild(skip);
        document.body.appendChild(tip);

        const arrow = document.createElement('div');
        arrow.id = 'coach-arrow';
        arrow.innerHTML = '<span>&#9660;</span>';
        document.body.appendChild(arrow);

        this._coachTip = tip;
        this._coachText = text;
        this._coachSkip = skip;
        this._coachArrow = arrow;
        this._coachKey = null;
        this._hudEls.push(tip, arrow);
        this._coachStep = 'move';
        document.body.classList.add('coaching');
    },

    // Called from openSubPage / closeSubPage / the 2D⇄3D toggle.
    _coachEvent(name) {
        const step = this._coachStep;
        if (!step || step === 'done') return;
        if (name === 'subpage-open' && (step === 'move' || step === 'chop')) {
            this._coachStep = 'back';
        } else if (name === 'subpage-close' && step === 'back') {
            this._coachStep = '3d';
            this._coach3dUntil = performance.now() + 7000;
        } else if (name === '3d' && step === '3d') {
            this._finishCoach(true);
        }
    },

    _finishCoach(celebrate) {
        this._coachStep = 'done';
        try { localStorage.setItem(COACH_KEY, '1'); } catch (e) {}
        document.body.classList.remove('coaching');
        if (this._coachTip) this._coachTip.remove();
        if (this._coachArrow) this._coachArrow.remove();
        if (this._actionBtn) this._actionBtn.classList.remove('coach-pulse');
        this._coachTip = this._coachArrow = null;
        if (celebrate) this.showToast(this.t('coachDone'), 3800);
    },

    _setCoachText(key) {
        const k = key + '|' + this.lang;
        if (this._coachKey === k) return;
        this._coachKey = k;
        this._coachText.textContent = this.t(key);
        this._coachSkip.textContent = this.t('coachSkip');
        // Restart the pop-in so each new instruction gets noticed.
        this._coachTip.classList.remove('pop');
        void this._coachTip.offsetWidth;
        this._coachTip.classList.add('pop');
    },

    // World → CSS-pixel position on screen, via the main camera.
    _coachScreenPos(x, y) {
        const cam = this.cameras.main;
        const rect = this.game.canvas.getBoundingClientRect();
        const sx = rect.width / this.scale.width;
        const sy = rect.height / this.scale.height;
        return {
            x: rect.left + (x - cam.worldView.x) * cam.zoom * sx,
            y: rect.top + (y - cam.worldView.y) * cam.zoom * sy,
        };
    },

    // Bobbing ▼ over an on-screen point; clamped to the screen edge and
    // rotated toward the target when it's off-screen.
    _placeCoachArrow(px, py) {
        const a = this._coachArrow;
        const W = window.innerWidth, H = window.innerHeight, m = 36;
        const onScreen = px > m && px < W - m && py > m + 30 && py < H - m;
        let x = px, y = py - 46, rot = 0;
        if (!onScreen) {
            const cx = W / 2, cy = H / 2;
            const ang = Math.atan2(py - cy, px - cx);
            const k = Math.min(
                Math.abs((W / 2 - m) / (Math.cos(ang) || 1e-6)),
                Math.abs((H / 2 - m) / (Math.sin(ang) || 1e-6))
            );
            x = cx + Math.cos(ang) * k;
            y = cy + Math.sin(ang) * k;
            rot = ang * 180 / Math.PI - 90; // ▼ points down (+90°) by default
        }
        a.style.display = 'block';
        a.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${rot}deg)`;
        a.classList.toggle('edge', !onScreen);
    },

    _updateCoach() {
        const step = this._coachStep;
        if (!step || step === 'done' || !this._coachTip) return;
        const hide = this.is3D || this.activeSubPage || this._botMode ||
            document.body.classList.contains('game-over-open') ||
            (this._tutorial && this._tutorial.classList.contains('open'));
        this._coachTip.style.display = hide ? 'none' : '';
        if (hide) { this._coachArrow.style.display = 'none'; return; }

        const touch = this.isTouch();
        if (step === 'move' && this.playerMoved) this._coachStep = 'chop';

        // The tip floats just above the player's head.
        const head = this._coachScreenPos(this.player.x, this.player.y - this.player.displayHeight * 0.5);
        this._coachTip.style.transform = `translate(${Math.round(head.x)}px, ${Math.round(head.y - 18)}px) translate(-50%, -100%)`;

        if (this._coachStep === 'move') {
            this._setCoachText(touch ? 'coachMoveTouch' : 'coachMoveDesktop');
            this._coachArrow.style.display = 'none';
        } else if (this._coachStep === 'chop') {
            const c = this.computer;
            const near = c && Phaser.Math.Distance.Between(c.x, c.y, this.player.x, this.player.y) < 220;
            this._setCoachText(near ? (touch ? 'coachChopNearTouch' : 'coachChopNearDesktop') : 'coachChopFar');
            if (this._actionBtn) this._actionBtn.classList.toggle('coach-pulse', !!near);
            if (c) {
                const p = this._coachScreenPos(c.x, c.y - c.displayHeight * 0.5);
                this._placeCoachArrow(p.x, p.y);
            }
        } else if (this._coachStep === '3d') {
            if (this._actionBtn) this._actionBtn.classList.remove('coach-pulse');
            this._setCoachText('coach3d');
            const btn = this.modeToggleBtn && this.modeToggleBtn.getBoundingClientRect();
            if (btn) this._placeCoachArrow(btn.left + btn.width / 2, btn.top - 8);
            if (performance.now() > this._coach3dUntil) this._finishCoach(true);
        }
    },
};
