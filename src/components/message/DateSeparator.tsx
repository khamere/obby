import type React from "react";
import { formatMessageDate } from "../../lib/messageTime";

interface DateSeparatorProps {
  date: Date;
  theme: string;
}

export const DateSeparator: React.FC<DateSeparatorProps> = ({
  date,
  theme,
}) => {
  return (
    <div
      className={`flex items-center text-xs text-${theme}-text-muted mb-2 select-none`}
    >
      <div className={`flex-grow border-t border-${theme}-dark-400`} />
      <div className="px-2">{formatMessageDate(date)}</div>
      <div className={`flex-grow border-t border-${theme}-dark-400`} />
    </div>
  );
};
