import { useContext, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { RegisterToastTarget } from "../../app/AppToastContext";
import { AppDialog } from "./AppDialog";
import "../../styles/common/creation-dialog.css";

type Props = Omit<ComponentProps<typeof AppDialog>, "contained" | "backdropClassName" | "className"> & {
  className?: string;
};

/** Keep creation forms outside clipped or transformed dock groups, even in narrow cards. */
export function CreationDialog({ className, children, ...props }: Props) {
  const register = useContext(RegisterToastTarget);
  return createPortal(
    <AppDialog {...props} backdropClassName="creation-backdrop"
      className={["creation-dialog", className].filter(Boolean).join(" ")}>
      {children}
      <div className="creation-notifications" ref={register} />
    </AppDialog>,
    document.body,
  );
}
