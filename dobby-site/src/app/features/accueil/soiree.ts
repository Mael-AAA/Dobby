import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { ACCUEIL } from '../../content/accueil';
import { DobbyFace } from '../../ui/dobby-face';
import { Fleche } from '../../ui/icons';
import { LitPhoto } from '../../ui/lit-photo';
import { onceVisible } from '../../ui/reveal.directive';

type Etape = (typeof ACCUEIL.soiree.etapes)[number];

interface Photo {
  nom: string;
  /** largeur / hauteur : le cadre a les mêmes proportions, la photo se voit en entier */
  ratio: number;
  /** la visière de Dobby, d'où part la lumière quand la photo s'allume (en % de la photo) */
  origine: string;
  /** visage dessiné sur la visière, dans le repère de l'image source (voir ui/dobby-face.ts) */
  visage?: { vw: number; vh: number; cx: number; cy: number; s: number; angle: number };
}

/** Une photo par heure de la soirée, dans l'ordre de ACCUEIL.soiree.etapes */
const PHOTOS: Photo[] = [
  { nom: 'menage', ratio: 1842 / 854, origine: '46% 17%' },
  { nom: 'fourneaux', ratio: 1672 / 941, origine: '61% 17%' },
  { nom: 'vaisselle', ratio: 1842 / 854, origine: '63% 20%' },
  { nom: 'linge2', ratio: 1672 / 941, origine: '58% 12%' },
  {
    nom: 'porte',
    ratio: 1492 / 941,
    origine: '61% 17%',
    visage: { vw: 1492, vh: 941, cx: 909, cy: 156, s: 0.17, angle: -7 },
  },
];

/** La photo la plus large fixe la hauteur du carrousel : elle doit tenir en entier, aperçu compris */
const RATIO_MAX = Math.max(...PHOTOS.map((p) => p.ratio));

/**
 * Largeur affichée de chaque photo, pour que le navigateur choisisse le bon fichier
 * (même calcul que --h dans soiree.css : 60 % de la hauteur d'écran sur ordinateur, la largeur ailleurs)
 */
const TAILLES = PHOTOS.map((p) => {
  const k = (p.ratio / RATIO_MAX).toFixed(3);
  return (
    `(min-width: 1024px) ${Math.round(60 * p.ratio)}vh, ` +
    `(min-width: 768px) calc((100vw - 208px) * ${k}), calc((100vw - 68px) * ${k})`
  );
});

/** Durée du glissement d'une image à l'autre (soiree.css) */
const GLISSEMENT = 900;

const mod = (k: number, n: number) => ((k % n) + n) % n;

interface Diapo {
  /** rang absolu : il augmente sans fin, la photo est celle du rang modulo 5 */
  k: number;
  etape: Etape;
  photo: Photo;
  tailles: string;
  /** décalage depuis l'image en cours : largeurs cumulées (en hauteurs d'image) et nombre d'intervalles */
  s: number;
  g: number;
}

/**
 * « Une soirée avec Dobby » : un carrousel de 17 h 30 à 19 h 30.
 * L'image en cours se voit en entier et s'allume (la lumière part du visage de Dobby),
 * l'aperçu de la suivante dépasse à droite : un clic dessus fait avancer la soirée, sans fin.
 * L'horloge roule d'une heure à l'autre, le ciel passe du crépuscule à la nuit.
 */
@Component({
  selector: 'app-soiree',
  imports: [LitPhoto, DobbyFace, Fleche],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  templateUrl: './soiree.html',
  styleUrl: './soiree.css',
})
export class Soiree {
  protected readonly t = ACCUEIL.soiree;
  protected readonly ratioMax = RATIO_MAX;
  private readonly n = this.t.etapes.length;

  /** rang de l'image en grand (la soirée recommence tous les cinq rangs) */
  protected readonly pos = signal(0);
  /** rangs présents dans la page : l'image d'avant (effacée), l'image en cours, l'aperçu, la suivante (hors écran) */
  private readonly fenetre = signal({ de: -1, a: 2 });
  /** le carrousel est arrivé à l'écran : l'image en cours s'allume */
  protected readonly vu = signal(false);

  protected readonly indice = computed(() => mod(this.pos(), this.n));
  protected readonly etape = computed(() => this.t.etapes[this.indice()]);
  protected readonly prochaine = computed(() => this.t.etapes[mod(this.pos() + 1, this.n)]);
  protected readonly ratioActif = computed(() => PHOTOS[this.indice()].ratio);

  protected readonly diapos = computed(() => {
    const p = this.pos();
    const { de, a } = this.fenetre();
    const liste: Diapo[] = [];
    for (let k = de; k <= a; k++) {
      let s = 0;
      for (let j = Math.min(k, p); j < Math.max(k, p); j++) s += PHOTOS[mod(j, this.n)].ratio;
      const i = mod(k, this.n);
      liste.push({ k, etape: this.t.etapes[i], photo: PHOTOS[i], tailles: TAILLES[i], s: k < p ? -s : s, g: k - p });
    }
    return liste;
  });

  protected readonly chiffres = computed(() => {
    const m = this.etape().minutes;
    const h = Math.floor(m / 60);
    const mn = m % 60;
    return [Math.floor(h / 10), h % 10, Math.floor(mn / 10), mn % 10];
  });
  protected readonly digits = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

  /** 0 au crépuscule (17 h 30), 1 à la nuit (19 h 30) : le ciel et le fil de la frise */
  protected readonly nuit = computed(() => this.indice() / (this.n - 1));

  private readonly piste = viewChild<ElementRef<HTMLElement>>('piste');
  /** rang visé par le dernier clic ; « pos » le rejoint deux rafraîchissements d'écran plus tard */
  private cible = 0;
  private image = 0;
  private rangement?: ReturnType<typeof setTimeout>;
  private depart?: { x: number; y: number; id: number };

  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      const el = this.piste()?.nativeElement;
      if (!el) {
        this.vu.set(true);
        return;
      }
      destroy.onDestroy(onceVisible(el, () => this.vu.set(true), 0.5));
    });
    destroy.onDestroy(() => {
      cancelAnimationFrame(this.image);
      clearTimeout(this.rangement);
    });
  }

  protected suivant() {
    this.aller(this.cible + 1);
  }

  protected precedent() {
    this.aller(this.cible - 1);
  }

  /** Aller à une heure de la frise : la soirée avance toujours, les images filent vers la gauche */
  protected vers(i: number) {
    this.aller(this.cible + mod(i - this.cible, this.n));
  }

  /** Au doigt : glisser vers la gauche fait avancer, vers la droite fait revenir */
  protected toucher(e: PointerEvent) {
    if (e.pointerType !== 'mouse') this.depart = { x: e.clientX, y: e.clientY, id: e.pointerId };
  }

  protected lacher(e: PointerEvent) {
    const d = this.depart;
    this.depart = undefined;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(e.clientY - d.y)) return;
    if (dx < 0) this.suivant();
    else this.precedent();
  }

  protected annuler() {
    this.depart = undefined;
  }

  /** Flèches du clavier, quand un bouton du carrousel a le focus */
  protected clavier(e: Event, sens: 1 | -1) {
    e.preventDefault();
    this.aller(this.cible + sens);
  }

  private aller(k: number) {
    if (k === this.cible) return;
    this.cible = k;
    // 1. les images de passage entrent dans la page, à leur place d'avant le mouvement…
    const f = this.fenetre();
    this.fenetre.set({ de: Math.min(f.de, k - 1), a: Math.max(f.a, k + 2) });
    // 2. …puis, une fois dessinées, toutes glissent ensemble
    cancelAnimationFrame(this.image);
    this.image = requestAnimationFrame(() => {
      this.image = requestAnimationFrame(() => this.pos.set(this.cible));
    });
    // 3. le mouvement fini, seules restent les images utiles
    clearTimeout(this.rangement);
    this.rangement = setTimeout(
      () => this.fenetre.set({ de: this.pos() - 1, a: this.pos() + 2 }),
      GLISSEMENT + 500,
    );
  }
}
