import { t } from "@lingui/core/macro";
import type React from "react";
import { useEffect, useRef } from "react";
import { FaTimes } from "react-icons/fa";
import { ircColors } from "../../lib/ircUtils";
import type { FormattingType } from "../../lib/messageFormatter";
import { BaseModal } from "../../lib/modal/BaseModal";

const ColorPicker: React.FC<{
  onSelect: (color: string, formatting: FormattingType[]) => void;
  onClose: () => void;
  selectedColor: string | null;
  selectedFormatting: FormattingType[];
  toggleFormatting: (format: FormattingType) => void;
  isNarrowView?: boolean;
}> = ({
  onSelect,
  onClose,
  selectedColor,
  selectedFormatting,
  toggleFormatting,
  isNarrowView = false,
}) => {
  const pickerRef = useRef<HTMLDivElement>(null);
  const standardColorNames = [
    t`White`,
    t`Black`,
    t`Blue`,
    t`Green`,
    t`Red`,
    t`Brown`,
    t`Purple`,
    t`Orange`,
    t`Yellow`,
    t`Light green`,
    t`Cyan`,
    t`Light cyan`,
    t`Light blue`,
    t`Pink`,
    t`Grey`,
    t`Light grey`,
  ];
  const swatchLabel = (color: string, index: number) =>
    color === "inherit"
      ? t`Default colour`
      : (standardColorNames[index] ?? t`Colour ${index}`);

  useEffect(() => {
    if (isNarrowView) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [onClose, isNarrowView]);

  const colorGrid = (
    <div
      className={`grid grid-cols-8 ${isNarrowView ? "gap-3 mb-6" : "gap-2 mb-4"}`}
    >
      {ircColors.map((color, index) => {
        // We mark only the first swatch of a repeated colour, since the formatter sends that code (98 repeats white, 00).
        const isSelected =
          ircColors.indexOf(selectedColor ?? "inherit") === index;
        const keyToken = `${color}-${index}`;
        return (
          <button
            key={keyToken}
            aria-label={swatchLabel(color, index)}
            aria-pressed={isSelected}
            className={`${isNarrowView ? "w-9 h-9" : "w-6 h-6"} rounded border-2 flex items-center justify-center ${
              isSelected
                ? "border-purple-500 shadow-md shadow-purple-500"
                : "border-discord-surface-raised"
            }`}
            style={{
              backgroundColor: color === "inherit" ? "transparent" : color,
            }}
            onClick={() => onSelect(color, selectedFormatting)}
          >
            {color === "inherit" && (
              <span className="text-xs text-purple-500 font-bold">
                <FaTimes />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );

  const formattingGrid = (
    <div className={`grid grid-cols-6 ${isNarrowView ? "gap-3" : "gap-2"}`}>
      <button
        className={`${isNarrowView ? "w-11 h-11" : "w-6 h-6"} rounded border-2 flex items-center justify-center ${
          selectedFormatting.includes("bold")
            ? "bg-discord-dark-200 text-discord-text-strong border-purple-500"
            : "bg-discord-dark-400 text-discord-text-muted hover:bg-discord-dark-300 border-discord-surface-raised"
        }`}
        onClick={() => toggleFormatting("bold")}
        aria-label={t`Bold`}
        aria-pressed={selectedFormatting.includes("bold")}
      >
        <span className="font-bold">B</span>
      </button>
      <button
        className={`${isNarrowView ? "w-11 h-11" : "w-6 h-6"} rounded border-2 flex items-center justify-center ${
          selectedFormatting.includes("italic")
            ? "bg-discord-dark-200 text-discord-text-strong border-purple-500"
            : "bg-discord-dark-400 text-discord-text-muted hover:bg-discord-dark-300 border-discord-surface-raised"
        }`}
        onClick={() => toggleFormatting("italic")}
        aria-label={t`Italic`}
        aria-pressed={selectedFormatting.includes("italic")}
      >
        <span className="italic">I</span>
      </button>
      <button
        className={`${isNarrowView ? "w-11 h-11" : "w-6 h-6"} rounded border-2 flex items-center justify-center ${
          selectedFormatting.includes("underline")
            ? "bg-discord-dark-200 text-discord-text-strong border-purple-500"
            : "bg-discord-dark-400 text-discord-text-muted hover:bg-discord-dark-300 border-discord-surface-raised"
        }`}
        onClick={() => toggleFormatting("underline")}
        aria-label={t`Underline`}
        aria-pressed={selectedFormatting.includes("underline")}
      >
        <span className="underline">U</span>
      </button>
      <button
        className={`${isNarrowView ? "w-11 h-11" : "w-6 h-6"} rounded border-2 flex items-center justify-center ${
          selectedFormatting.includes("strikethrough")
            ? "bg-discord-dark-200 text-discord-text-strong border-purple-500"
            : "bg-discord-dark-400 text-discord-text-muted hover:bg-discord-dark-300 border-discord-surface-raised"
        }`}
        onClick={() => toggleFormatting("strikethrough")}
        aria-label={t`Strikethrough`}
        aria-pressed={selectedFormatting.includes("strikethrough")}
      >
        <span className="line-through">S</span>
      </button>
      <button
        className={`${isNarrowView ? "w-11 h-11" : "w-6 h-6"} rounded border-2 flex items-center justify-center ${
          selectedFormatting.includes("monospace")
            ? "bg-discord-dark-200 text-discord-text-strong border-purple-500"
            : "bg-discord-dark-400 text-discord-text-muted hover:bg-discord-dark-300 border-discord-surface-raised"
        }`}
        onClick={() => toggleFormatting("monospace")}
        aria-label={t`Monospace`}
        aria-pressed={selectedFormatting.includes("monospace")}
      >
        <span className="font-mono text-xs">M</span>
      </button>
    </div>
  );

  if (isNarrowView) {
    return (
      <BaseModal
        isOpen={true}
        onClose={onClose}
        title={t`Color & Formatting`}
        maxWidth="sm"
        closeOnClickOutside={true}
        closeOnEsc={true}
      >
        <div className="p-4">
          {colorGrid}
          {formattingGrid}
        </div>
      </BaseModal>
    );
  }

  return (
    <div
      ref={pickerRef}
      className="absolute bottom-16 right-4 z-50 bg-discord-dark-300 p-4 rounded shadow-lg"
    >
      {colorGrid}
      {formattingGrid}

      <button
        onClick={onClose}
        className="w-full mt-2 bg-discord-primary text-white py-2 rounded font-medium hover:bg-opacity-80 transition-opacity"
      >
        Close
      </button>
    </div>
  );
};

export default ColorPicker;
