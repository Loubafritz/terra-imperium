// Interface en jeu : barre des ressources, messages, panneau de sélection et boutons de commande.
import type { Session, Tone } from '../app/session';
import { canTrain } from '../game/commands';
import { AGE2_COST, AGE2_TIME, BUILDINGS, BUILD_ORDER, CARRY_CAP, RES_LABEL, RESOURCES, UNITS } from '../game/data';
import { AI, GAIA, PLAYER, type BuildingKind, type Entity, type ResType, type UnitKind } from '../game/types';

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément introuvable : #${id}`);
  return el;
}

/** Écrit la valeur d'un indicateur de la barre supérieure (élément `.val`). */
function setVal(id: string, text: string): void {
  const node = $(id).querySelector<HTMLElement>('.val');
  if (node && node.textContent !== text) node.textContent = text;
}

const RES_ORDER: ResType[] = ['food', 'wood', 'gold', 'stone'];

/** Icône 3D de chaque ressource, la même que sur la carte : le sens ne repose plus sur la couleur seule. */
const RES_ICON: Record<ResType, string> = { food: 'berry', wood: 'tree', gold: 'gold', stone: 'stone' };

interface CmdButton {
  key: string;
  icon: string | null;
  label: string;
  /** Symbole affiché à la place de l'icône quand il n'y en a pas. */
  glyph?: string;
  hotkey: string;
  cost: Partial<Record<ResType, number>> | null;
  enabled: boolean;
  active: boolean;
  title: string;
  onClick: () => void;
}

/** Coût d'un bouton : pictogramme de chaque ressource suivi de son montant. */
function costHtml(cost: Partial<Record<ResType, number>> | null, icons: Map<string, string>): string {
  if (!cost) return '';
  return (Object.keys(cost) as ResType[])
    .filter((k) => (cost[k] ?? 0) > 0)
    .map((k) => {
      const src = icons.get(RES_ICON[k]);
      const ico = src ? `<img class="res-ico" src="${src}" alt="" />` : '';
      return `<span class="c" title="${RES_LABEL[k]}">${ico}${cost[k]}</span>`;
    })
    .join('');
}

function costText(cost: Partial<Record<ResType, number>>): string {
  return (Object.keys(cost) as ResType[])
    .filter((k) => (cost[k] ?? 0) > 0)
    .map((k) => `${cost[k]} ${RES_LABEL[k].toLowerCase()}`)
    .join(', ');
}

export class Hud {
  private readonly session: Session;
  private readonly icons: Map<string, string>;
  private acc = 0;
  private cmdSig = '';
  private infoSig = '';
  private queueSig = '';

  constructor(session: Session, icons: Map<string, string>) {
    this.session = session;
    this.icons = icons;
    this.fillTopbarIcons();
  }

  /** Remplit les pictogrammes de la barre supérieure (balises img.res-ico[data-ico]). */
  private fillTopbarIcons(): void {
    document.querySelectorAll<HTMLImageElement>('img.res-ico[data-ico]').forEach((img) => {
      const src = this.icons.get(img.dataset.ico ?? '');
      if (src) img.src = src;
    });
  }

  setVisible(v: boolean): void {
    $('hud').classList.toggle('hidden', !v);
  }

  /** Affiche un message temporaire en haut de l'écran. */
  message(text: string, tone: Tone): void {
    const box = $('messages');
    const el = document.createElement('div');
    el.className = `msg ${tone}`;
    el.textContent = text;
    box.appendChild(el);
    while (box.children.length > 5) box.firstElementChild?.remove();
    window.setTimeout(() => el.classList.add('out'), 3600);
    window.setTimeout(() => el.remove(), 4200);
  }

  /** Mise à jour cadencée à 10 Hz : suffisant pour l'interface et peu coûteux. */
  update(dt: number): void {
    this.acc += dt;
    if (this.acc < 0.1) return;
    this.acc = 0;
    this.topbar();
    this.selectionInfo();
    this.commands();
  }

  // ------------------------------------------------------------------ barre supérieure

  private topbar(): void {
    const s = this.session;
    const res = s.player.res;
    for (const r of RES_ORDER) setVal(`res-${r}`, Math.floor(res[r]).toLocaleString('fr-FR'));
    const pop = s.population();
    setVal('res-pop', `${pop.used} / ${pop.cap}`);
    $('res-pop').classList.toggle('full', pop.used >= pop.cap);
    $('age').textContent = s.player.age === 1 ? 'Âge sombre' : 'Âge féodale';
    const t = Math.floor(s.time);
    const mm = String(Math.floor(t / 60)).padStart(2, '0');
    const ss = String(t % 60).padStart(2, '0');
    $('clock').textContent = s.paused ? `Pause · ${mm}:${ss}` : `${mm}:${ss}`;
    $('btn-pause').textContent = s.paused ? 'Reprendre' : 'Pause';
  }

  // ------------------------------------------------------------------ panneau de sélection

  private selectionInfo(): void {
    const s = this.session;
    const ids = Array.from(s.selection);
    const sig = ids.join(',') + '|' + (ids.length === 1 ? this.statusSig(ids[0]) : '');
    if (sig === this.infoSig) return;
    this.infoSig = sig;

    const name = $('info-name');
    const owner = $('info-owner');
    const desc = $('info-desc');
    const hp = $('info-hp');
    const status = $('info-status');
    const stack = $('info-stack');
    stack.innerHTML = '';
    status.textContent = '';

    if (ids.length === 0) {
      name.textContent = 'Aucune sélection';
      owner.textContent = '';
      owner.className = '';
      desc.textContent = 'Cliquez sur une unité ou un bâtiment. Glissez la souris pour sélectionner plusieurs unités. Clic droit pour donner un ordre.';
      hp.classList.add('hidden');
      return;
    }

    if (ids.length === 1) {
      const e = s.world.get(ids[0]);
      if (!e) {
        name.textContent = '—';
        hp.classList.add('hidden');
        return;
      }
      name.textContent = this.kindName(e.kind);
      owner.textContent = e.owner === PLAYER ? 'Votre empire' : e.owner === AI ? 'Empire rival' : e.owner === GAIA ? 'Ressource naturelle' : '';
      owner.className = e.owner === PLAYER ? 'own' : e.owner === AI ? 'enemy' : '';
      desc.textContent = this.entityDesc(e);
      if (e.kind in UNITS || e.kind in BUILDINGS) {
        hp.classList.remove('hidden');
        const ratio = Math.max(0, e.hp / e.maxHp);
        $('info-hp-fill').style.width = `${Math.round(ratio * 100)}%`;
        $('info-hp-text').textContent = `${Math.ceil(Math.max(0, e.hp))} / ${e.maxHp}`;
      } else {
        hp.classList.add('hidden');
      }
      status.textContent = this.statusText(e);
      return;
    }

    name.textContent = `${ids.length} sélectionnés`;
    owner.textContent = '';
    owner.className = '';
    desc.textContent = '';
    hp.classList.add('hidden');
    const counts = new Map<string, number>();
    for (const id of ids) {
      const e = s.world.get(id);
      if (e) counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1);
    }
    for (const [kind, n] of counts) {
      const item = document.createElement('div');
      item.className = 'stack-item';
      const src = this.icons.get(kind);
      if (src) {
        const img = document.createElement('img');
        img.src = src;
        img.alt = '';
        item.append(img);
      }
      const txt = document.createElement('span');
      txt.textContent = `${n} × ${this.kindName(kind)}`;
      item.append(txt);
      stack.appendChild(item);
    }
  }

  private statusSig(id: number): string {
    const e = this.session.world.get(id);
    if (!e) return 'x';
    return [e.order.k, e.phase, e.carry, e.built, Math.floor(e.bp * 20), e.queue.length, Math.ceil(e.hp), e.amount].join(':');
  }

  private kindName(kind: string): string {
    if (kind in UNITS) return UNITS[kind as UnitKind].name;
    if (kind in BUILDINGS) return BUILDINGS[kind as BuildingKind].name;
    if (kind in RESOURCES) return RESOURCES[kind as keyof typeof RESOURCES].name;
    return kind;
  }

  private entityDesc(e: Entity): string {
    if (e.kind in UNITS) return UNITS[e.kind as UnitKind].desc;
    if (e.kind in BUILDINGS) return BUILDINGS[e.kind as BuildingKind].desc;
    if (e.kind in RESOURCES) {
      const def = RESOURCES[e.kind as keyof typeof RESOURCES];
      return `${RES_LABEL[def.res]} · il reste ${Math.max(0, Math.floor(e.amount))}`;
    }
    return '';
  }

  private statusText(e: Entity): string {
    if (e.dead) return 'Détruit';
    if (e.kind in BUILDINGS) {
      if (!e.built) return `En construction : ${Math.floor(e.bp * 100)} %`;
      const q = e.queue[0];
      if (q) {
        const what = q.kind === 'age' ? 'Âge féodale' : UNITS[q.kind].name;
        return `Production : ${what} (${Math.floor((q.t / q.total) * 100)} %)`;
      }
      return 'Prêt';
    }
    if (e.kind in UNITS) {
      let text: string;
      switch (e.order.k) {
        case 'move':
          text = 'En marche';
          break;
        case 'attackmove':
          text = 'En attaque';
          break;
        case 'attack':
          text = 'Attaque';
          break;
        case 'build':
          text = 'Construction';
          break;
        case 'gather':
          text = e.phase === 1 ? 'Récolte' : e.phase === 2 ? 'Rapporte la récolte' : 'Se rend au gisement';
          break;
        default:
          text = 'Au repos';
      }
      if (e.carry > 0 && e.carryType) text += ` · transporte ${e.carry}/${CARRY_CAP} ${RES_LABEL[e.carryType].toLowerCase()}`;
      return text;
    }
    return '';
  }

  // ------------------------------------------------------------------ boutons de commande

  private commands(): void {
    const s = this.session;
    const sel = s.selectedOwn();
    const buildings = sel.filter((e) => e.kind in BUILDINGS);
    const units = sel.filter((e) => e.kind in UNITS);
    const trainer = buildings.find((b) => canTrain(b)) ?? null;
    const buttons: CmdButton[] = [];
    let title = 'Commandes';

    if (trainer) {
      title = this.kindName(trainer.kind);
      for (const kind of BUILDINGS[trainer.kind as BuildingKind].train) buttons.push(this.trainButton(kind));
      if (trainer.kind === 'tc') buttons.push(this.ageButton(trainer));
    } else if (units.some((u) => u.kind === 'villager')) {
      title = 'Construire';
      BUILD_ORDER.forEach((kind, i) => buttons.push(this.buildButton(kind, i + 1)));
    } else if (buildings.length > 0) {
      title = this.kindName(buildings[0].kind);
    }
    if (units.length > 0) {
      buttons.push({
        key: 'stop',
        icon: null,
        label: 'Arrêter',
        glyph: '✕',
        hotkey: 'X',
        cost: null,
        enabled: true,
        active: false,
        title: 'Arrête les unités sélectionnées',
        onClick: () => s.stopSelected(),
      });
      if (units.some((u) => u.kind !== 'villager')) {
        buttons.push({
          key: 'attack',
          icon: null,
          label: 'Attaquer',
          glyph: '➤',
          hotkey: 'G',
          cost: null,
          enabled: true,
          active: s.attackMode,
          title: 'Puis cliquez sur une cible ennemie ou sur le sol',
          onClick: () => {
            s.attackMode = true;
            this.message('Choisissez une cible ou un point du sol', 'info');
          },
        });
      }
    }

    const sig = title + '|' + buttons.map((b) => `${b.key}:${b.enabled ? 1 : 0}:${b.active ? 1 : 0}`).join(',');
    if (sig !== this.cmdSig) {
      this.cmdSig = sig;
      $('cmd-title').textContent = title;
      $('cmd-grid').replaceChildren(...buttons.map((b) => this.renderButton(b)));
    }
    this.renderQueue(trainer);
  }

  private renderButton(b: CmdButton): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.className = 'cmd' + (b.enabled ? '' : ' dim') + (b.active ? ' active' : '');
    btn.title = b.cost && Object.keys(b.cost).length > 0 ? `${b.title}\nCoût : ${costText(b.cost)}` : b.title;
    const icon = b.icon ? `<img src="${b.icon}" alt="" />` : `<span class="cmd-glyph">${b.glyph ?? b.label.slice(0, 2)}</span>`;
    btn.innerHTML = `${icon}<span class="hotkey">${b.hotkey}</span><span class="cmd-label">${b.label}</span><span class="cmd-cost">${costHtml(b.cost, this.icons)}</span>`;
    btn.addEventListener('click', () => b.onClick());
    return btn;
  }

  /** File de production : reconstruite seulement quand elle change, la barre est mise à jour à chaque passage. */
  private renderQueue(trainer: Entity | null): void {
    const box = $('cmd-queue');
    if (!trainer || trainer.queue.length === 0) {
      if (this.queueSig !== '') {
        box.replaceChildren();
        this.queueSig = '';
      }
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    const sig = `${trainer.id}:${trainer.queue.map((q) => q.kind).join(',')}`;
    if (sig !== this.queueSig) {
      this.queueSig = sig;
      const rows = trainer.queue.map((q, i) => {
        const row = document.createElement('button');
        row.className = 'qitem';
        row.title = 'Cliquer pour annuler et être remboursé';
        const name = document.createElement('span');
        name.className = 'qname';
        name.textContent = q.kind === 'age' ? 'Âge féodale' : UNITS[q.kind].name;
        const bar = document.createElement('span');
        bar.className = 'qbar';
        bar.appendChild(document.createElement('span'));
        row.append(name, bar);
        row.addEventListener('click', () => this.session.cancelQueue(trainer.id, i));
        return row;
      });
      box.replaceChildren(...rows);
    }
    trainer.queue.forEach((q, i) => {
      const fill = box.children[i]?.querySelector<HTMLElement>('.qbar > span');
      if (fill) fill.style.width = `${i === 0 ? Math.floor((q.t / q.total) * 100) : 0}%`;
    });
  }

  private trainButton(kind: UnitKind): CmdButton {
    const s = this.session;
    const def = UNITS[kind];
    const popOk = s.world.popUsed(PLAYER) + s.world.queuedUnits(PLAYER) + def.pop <= s.world.popCap(PLAYER);
    const ageOk = def.age <= s.player.age;
    const afford = s.world.canAfford(PLAYER, def.cost);
    let reason = '';
    if (!ageOk) reason = " — nécessite l'Âge féodale";
    else if (!popOk) reason = ' — population maximale atteinte';
    else if (!afford) reason = ' — ressources insuffisantes';
    return {
      key: `train-${kind}`,
      icon: this.icons.get(kind) ?? null,
      label: def.name,
      hotkey: '',
      cost: def.cost,
      enabled: popOk && ageOk && afford,
      active: false,
      title: def.desc + reason,
      onClick: () => s.trainUnit(kind),
    };
  }

  private ageButton(trainer: Entity): CmdButton {
    const s = this.session;
    const researching = trainer.queue.some((q) => q.kind === 'age');
    const reached = s.player.age === 2;
    let reason = '';
    if (reached) reason = ' — déjà atteint';
    else if (researching) reason = ' — recherche en cours';
    else if (!s.canResearch()) reason = ' — ressources insuffisantes';
    return {
      key: 'age',
      icon: null,
      label: 'Âge féodale',
      glyph: 'II',
      hotkey: '',
      cost: reached ? null : AGE2_COST,
      enabled: !reached && !researching && s.canResearch(),
      active: false,
      title: `Améliore votre civilisation (${AGE2_TIME} s). Débloque le champ de tir et l'écurie.${reason}`,
      onClick: () => s.research(),
    };
  }

  private buildButton(kind: BuildingKind, n: number): CmdButton {
    const s = this.session;
    const def = BUILDINGS[kind];
    const ageOk = def.age <= s.player.age;
    const afford = s.world.canAfford(PLAYER, def.cost);
    let reason = '';
    if (!ageOk) reason = " — nécessite l'Âge féodale";
    else if (!afford) reason = ' — ressources insuffisantes';
    return {
      key: `build-${kind}`,
      icon: this.icons.get(kind) ?? null,
      label: def.name,
      hotkey: String(n),
      cost: def.cost,
      enabled: ageOk && afford,
      active: s.placing === kind,
      title: def.desc + reason,
      onClick: () => s.beginPlacement(kind),
    };
  }
}
