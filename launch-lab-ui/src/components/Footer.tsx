import React from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Users } from "lucide-react";
import { WEBSITE } from "@/lib/site";

const linkClass =
  "flex items-center gap-1.5 rounded-full py-1 text-gray-400 transition-colors hover:text-orange-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const Footer: React.FC = () => (
  <footer className="px-1 py-6">
    <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 text-sm text-gray-400 sm:flex-row">
      <span>
        Pearl Labs, Uganda. Runs on{" "}
        <a
          href="https://github.com/huggingface/lerobot"
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-gray-200 hover:text-white"
        >
          LeRobot
        </a>
      </span>
      <nav aria-label="Pearl Labs" className="flex items-center gap-5">
        <Link to="/community" className={linkClass}>
          <Users className="h-4 w-4" />
          <span>Community</span>
        </Link>
        <a href={WEBSITE} target="_blank" rel="noopener noreferrer" className={linkClass}>
          <span>Pearl Labs website</span>
          <ArrowUpRight className="h-3.5 w-3.5" />
        </a>
      </nav>
    </div>
  </footer>
);

export default Footer;
