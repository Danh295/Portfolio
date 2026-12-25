// The resume's text, copied by hand from public/Danny_s_Resume.pdf for the shell's resume.md.
// After replacing the PDF, edit this to match: test/resume.test.mjs reads both and compares the
// strings here, in the order they're written, with the PDF's text, and each `href` with its links
// (`kind` is the shell's own label). So the keys stay in the page's order. Casing is the site's
// voice, like the rest of src/data.

export const resume = {
  name: "danny hu",
  links: [
    {
      kind: "portfolio",
      text: "danh295.github.io/Portfolio",
      href: "https://danh295.github.io/Portfolio/",
    },
    {
      kind: "linkedin",
      text: "linkedin.com/in/danny-hu",
      href: "https://www.linkedin.com/in/danny-hu-395380225/",
    },
    { kind: "github", text: "github.com/Danh295", href: "https://github.com/Danh295" },
  ],
  education: {
    heading: "education",
    entries: [
      {
        school: "University of Waterloo & Wilfrid Laurier University",
        loc: "waterloo, on",
        degree:
          "honours bachelor of computer science & bachelor of business administration double degree",
        dates: "sep 2023 – present",
      },
    ],
  },
  skills: {
    heading: "technical skills",
    entries: [
      { label: "languages", value: "JavaScript/TypeScript, Python, SQL (Oracle), C/C++, HTML/CSS" },
      {
        label: "frameworks/libraries",
        value: "React, Next.js, FastAPI, Node.js, Tailwind CSS, OpenCV, PyTorch, Hugging Face",
      },
      {
        label: "tools",
        value:
          "Git/GitHub, Linux (Bash, Make, GDB, Valgrind), MongoDB, Figma, py-spy, line_profiler, psutil",
      },
    ],
  },
  experience: {
    heading: "experience",
    entries: [
      {
        title: "software solutions developer co-op",
        dates: "sep 2026 – present",
        org: "Independent Electricity System Operator (IESO)",
        loc: "mississauga, on",
        bullets: [
          "developing a Python performance monitoring wrapper on psutil for deployment on a Windows QA server, capturing process-level CPU and memory metrics from scripts without modifying their source.",
          "black-box and integration tested psutil, py-spy, line_profiler, and tracemalloc against unmodifiable target programs, validating Windows compatibility under enterprise-approved package constraints.",
          "benchmarked profiling overhead across tools, ranging from 0.5% (psutil) to 31.8% (tracemalloc) on tested workflows, and presented the trade-offs to the Solutions Development team, scoping psutil for the initial production rollout.",
          "code-reviewed Python data pipelines and Oracle SQL queries for correctness, security, and maintainability.",
        ],
      },
      {
        title: "software developer co-op",
        dates: "jan 2026 – apr 2026",
        org: "City of Waterloo",
        loc: "waterloo, on",
        bullets: [
          "independently built a full-stack web app to digitize handwritten parking tickets, achieving 92.3% per-field accuracy across 15 extracted fields per page on a 39-page labeled benchmark dataset.",
          "designed a 10-stage computer vision pipeline in Python using OpenCV and FastAPI, combining grid-snap zone detection, contour-based checkbox analysis, and a plate OCR fallback merging PaddleOCR with a fine-tuned TrOCR model via character-level SequenceMatcher alignment.",
          "fine-tuned Microsoft’s TrOCR-base-handwritten on real plate crops using PEFT/LoRA, merging the adapter into the base weights at startup so inference runs with no added latency.",
          "shipped a Next.js, React, TypeScript frontend with in-browser camera capture and an editable multi-page review, running fully local inference with no cloud APIs to meet municipal data-privacy requirements.",
        ],
      },
      {
        title: "web developer associate",
        dates: "jan 2025 – apr 2025",
        org: "CiviConnect",
        loc: "lincoln, on",
        bullets: [
          "developed a travel-agency web app for lincoln, on in React, Next.js, and Strapi, featuring a Google Places API map, filterable events, user authentication, reviews, and a calendar-based itinerary builder.",
          "delivered a client site for the Welland Law Association in React, Tailwind CSS, and Next.js, backed by a custom Strapi schema with search and filtering across site content.",
        ],
      },
    ],
  },
  projects: {
    heading: "projects",
    entries: [
      {
        name: "opera ai",
        href: "https://github.com/smitsp11/HackCanada26",
        note: "(Hack Canada 2x winner)",
        stack: "FastAPI, Python, Next.js, Gemini API",
        date: "mar 2026",
        bullets: [
          "won $2,000+ across two tracks at Hack Canada 2026 with a multimodal appliance repair assistant; co-built the backend and AI workflow.",
          "implemented FastAPI microservices that pass user-uploaded media to Gemini multimodal models and return step-by-step repair instructions.",
          "integrated Cloudinary for media handling and ElevenLabs for voice output into the Next.js frontend within the 48-hour build window.",
        ],
      },
      {
        name: "puppetmaster",
        href: "https://github.com/Danh295/PuppetMaster",
        note: "(DDC x Ignition Hacks 2nd place)",
        stack: "React, Next.js, MediaPipe, HTML5 Canvas",
        date: "apr 2026",
        bullets: [
          "won 2nd place with a browser-based animation studio that animates 2D characters from live webcam motion.",
          "mapped 33 MediaPipe pose landmarks to joint rotations on a 2D puppet drawn in HTML5 Canvas at ~30 fps.",
          "kept React re-renders to ~4/sec by holding per-frame pose data in refs outside the render cycle; added gesture-controlled recording, a trimmable timeline, and HTML export.",
        ],
      },
    ],
  },
};
