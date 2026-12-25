"use client";

import { useEffect, useRef, useState } from "react";
import { CHAPTERS, chapterAt, mayStartByItself, type Chapter } from "@/src/features/landing/domain/chapters";
import styles from "./landing.module.css";

const reducedMotion = "(prefers-reduced-motion: reduce)";
const reducedData = "(prefers-reduced-data: reduce)";
const asks = (query: string) => window.matchMedia(query).matches;
const connection = () => (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection;
const wantsLessMotion = () => asks(reducedMotion) || document.documentElement.dataset.reduceMotion === "true";
const wantsLessData = () => Boolean(connection()?.saveData) || asks(reducedData);

/** Asked when the film comes on screen, so a window made narrower counts. */
function mayStartNow() {
  return mayStartByItself({
    // The width where landing.module.css puts everything in one column.
    wide: !asks("(max-width: 980px)"),
    reduceMotion: wantsLessMotion(),
    saveData: wantsLessData(),
  });
}

/** Calls back when Reduce Motion or data saving may have changed. Returns how to stop. */
function watchPreferences(changed: () => void) {
  const sources = [window.matchMedia(reducedMotion), window.matchMedia(reducedData), connection()];
  const appSetting = new MutationObserver(changed);

  for (const source of sources) source?.addEventListener("change", changed);
  appSetting.observe(document.documentElement, { attributeFilter: ["data-reduce-motion"] });
  return () => {
    for (const source of sources) source?.removeEventListener("change", changed);
    appSetting.disconnect();
  };
}

const textId = (chapter: Chapter) => `chapter-${chapter.id}`;
const clock = (seconds: number) => `0:${String(Math.floor(seconds)).padStart(2, "0")}`;

export function FilmWithChapters() {
  const stage = useRef<HTMLDivElement>(null);
  const film = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLSpanElement>(null);
  // What to do when the film comes on screen: start if it may, go on after
  // resting off screen, or leave it as the visitor left it.
  const onReturn = useRef<"start" | "resume" | "stay">("start");
  // Started by the page and not taken over by the visitor since.
  const startedByPage = useRef(false);
  // How much of the film is on screen, from 0 to 1.
  const inView = useRef(0);
  // Where to go once the film's length is known.
  const waitingJump = useRef<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [current, setCurrent] = useState<Chapter | null>(null);

  // The buttons follow the film itself. A film that failed still says it isn't
  // paused.
  function followFilm() {
    const video = film.current;
    if (!video) return;
    setPlaying(!video.paused && !video.error);
    setMuted(video.muted);
  }

  function start() {
    const video = film.current;
    if (!video) return;
    onReturn.current = "stay";
    startedByPage.current = false;
    if (video.error) {
      // Loading again starts at 0, so keep the place, or the chapter waiting.
      waitingJump.current ??= video.currentTime;
      video.load();
    }
    // Refused, or paused before it began: the still image or the last picture
    // stays.
    video.play().catch(followFilm);
  }

  /** For a press: the buttons and the list can be on screen without the film. */
  function startInView() {
    start();
    if (inView.current >= 0.5) return;
    if (inView.current === 0) {
      // Rests until it arrives, in case the visitor scrolls away first.
      onReturn.current = "resume";
      film.current?.pause();
    }
    stage.current?.scrollIntoView({ behavior: wantsLessMotion() ? "auto" : "smooth", block: "start" });
  }

  function togglePlaying() {
    if (playing) {
      onReturn.current = "stay";
      film.current?.pause();
    } else {
      startInView();
    }
  }

  function toggleSound() {
    const video = film.current;
    if (!video) return;
    video.muted = !video.muted;
    if (!video.muted) startInView();
  }

  function jumpTo(chapter: Chapter) {
    const video = film.current;
    if (!video) return;
    // Just inside, because a browser may land a hair before the time it's given.
    const at = chapter.start + 0.05;

    if (video.readyState === HTMLMediaElement.HAVE_NOTHING || video.error) {
      waitingJump.current = at;
    } else {
      waitingJump.current = null;
      video.currentTime = at;
    }
    setCurrent(chapter);
    startInView();
  }

  function finishJump() {
    if (film.current && waitingJump.current !== null) film.current.currentTime = waitingJump.current;
    waitingJump.current = null;
  }

  // The bar is written here, so a tick only renders when the chapter changes.
  function followTime() {
    if (!film.current || waitingJump.current !== null) return;
    const seconds = film.current.currentTime;
    const chapter = chapterAt(seconds);

    setCurrent(chapter);
    if (chapter && bar.current) {
      bar.current.style.transform = `scaleX(${(seconds - chapter.start) / (chapter.end - chapter.start)})`;
    }
  }

  useEffect(() => {
    const video = film.current;
    if (!video) return;
    // Here and not as a prop: React leaves `muted` out of the server's HTML and
    // doesn't add it later.
    video.muted = true;

    const observer = new IntersectionObserver(
      (entries) => {
        const { isIntersecting, intersectionRatio } = entries[entries.length - 1];
        inView.current = intersectionRatio;

        if (!isIntersecting) {
          if (video.paused) return;
          onReturn.current = "resume";
          video.pause();
          return;
        }
        if (intersectionRatio < 0.5) return;

        const starts = onReturn.current === "start" && mayStartNow();
        const resumes =
          onReturn.current === "resume" && !(startedByPage.current && (wantsLessMotion() || wantsLessData()));
        if (starts || resumes) {
          onReturn.current = "stay";
          if (starts) startedByPage.current = true;
          video.play().catch(() => setPlaying(!video.paused && !video.error));
        }
      },
      { threshold: [0, 0.5] },
    );
    observer.observe(video);

    const stopWatching = watchPreferences(() => {
      if (startedByPage.current && !video.paused && (wantsLessMotion() || wantsLessData())) video.pause();
    });
    return () => {
      observer.disconnect();
      stopWatching();
    };
  }, []);

  return (
    <>
      <div ref={stage} id="film" className={styles.stage}>
        <div className={styles.frame}>
          {/* Nothing is downloaded until play() asks for it. */}
          <video
            ref={film}
            className={styles.film}
            src="/film/thales-film-v1.mp4"
            poster="/film/thales-film-v1.jpg"
            preload="none"
            playsInline
            loop
            aria-label="The Thales film, 42 seconds, music only. The chapters describe each part."
            onPlay={followFilm}
            onPause={followFilm}
            onError={followFilm}
            onVolumeChange={followFilm}
            onLoadedMetadata={finishJump}
            onTimeUpdate={followTime}
          />
        </div>
        <div className={styles.controls}>
          <button type="button" className={`${styles.control} ${styles.play}`} onClick={togglePlaying}>
            {playing ? "Pause" : "Play"}
          </button>
          <button type="button" className={`${styles.control} ${styles.sound}`} onClick={toggleSound}>
            {muted ? "Sound on" : "Sound off"}
          </button>
          <span className={styles.note}>Choose a part to jump to it.</span>
        </div>
      </div>

      <div className={styles.chapters}>
        <ol aria-label="Chapters of the film">
          {CHAPTERS.map((chapter) => {
            const isCurrent = chapter.id === current?.id;

            return (
              <li key={chapter.id}>
                <button
                  type="button"
                  className={styles.chapter}
                  aria-current={isCurrent ? "true" : undefined}
                  aria-describedby={isCurrent ? textId(chapter) : undefined}
                  onClick={() => jumpTo(chapter)}
                >
                  {isCurrent ? <span ref={bar} className={styles.progress} data-progress aria-hidden="true" /> : null}
                  <span className={styles.chapterHead}>
                    <span>{chapter.name}</span>
                    <span className={styles.chapterTime}>{clock(chapter.start)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        {/* All six lie on top of each other, so the longest keeps the space and
            nothing moves. Hidden ones aren't read out or found. */}
        <div className={styles.chapterTexts}>
          {CHAPTERS.map((chapter) => (
            <span
              key={chapter.id}
              id={textId(chapter)}
              className={styles.chapterText}
              style={{ visibility: chapter.id === current?.id ? "visible" : "hidden" }}
            >
              {chapter.text}
            </span>
          ))}
        </div>
      </div>
    </>
  );
}
