import { useLingui } from "@lingui/react/macro";
import type React from "react";
import { FaCheck } from "react-icons/fa";
import useStore from "../../store";
import Menu from "../ui/Menu";

interface ServerRowMenuProps {
  serverId: string;
  anchor: HTMLElement | null;
  onClose: () => void;
}

/** The menu of a row in the server list, opened by a right-click while the
 *  row shows unread messages. */
export const ServerRowMenu: React.FC<ServerRowMenuProps> = ({
  serverId,
  anchor,
  onClose,
}) => {
  const { t } = useLingui();
  return (
    <Menu
      isOpen={!!anchor}
      anchorElement={anchor}
      placement="side"
      onClose={onClose}
      menuItems={[
        {
          id: "read",
          label: t`Mark as read`,
          icon: <FaCheck />,
          onClick: () => useStore.getState().markAllRead(serverId),
        },
      ]}
    />
  );
};

export default ServerRowMenu;
