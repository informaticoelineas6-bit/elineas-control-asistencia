import type { Permissions } from "@elineas/validations";
import { Check, ChevronDown, LogOut, Monitor, Moon, Sun } from "lucide-react";
import { Button } from "#/components/ui/button.tsx";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { ROLE_LABELS } from "#/modules/auth/navigation.ts";
import { useLogout } from "#/modules/auth/session.ts";
import { THEME_LABELS, type Theme } from "#/modules/theme/theme.ts";
import { useTheme } from "#/modules/theme/use-theme.ts";

const ICONS: Record<Theme, typeof Sun> = {
	light: Sun,
	dark: Moon,
	system: Monitor,
};

const ORDER: Theme[] = ["light", "dark", "system"];

/**
 * Menú de usuario del header: datos de la cuenta, tema y cierre de sesión.
 *
 * El tema son tres opciones y no un interruptor de dos: con un interruptor,
 * "seguir al sistema" se pierde en cuanto alguien lo toca una vez.
 */
export function UserMenu({ session }: { session: Permissions }) {
	const logout = useLogout();
	const { theme, setTheme } = useTheme();
	const { user, profile, effectiveRole } = session;
	const name = profile?.fullName || user.email;

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button variant="ghost" className="h-9 gap-2 px-2">
					<span className="flex size-7 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground">
						{name.trim().charAt(0).toUpperCase()}
					</span>
					<span className="hidden max-w-40 flex-col text-left leading-tight sm:flex">
						<span className="truncate text-sm font-medium">{name}</span>
						<span className="truncate text-xs text-muted-foreground">
							{ROLE_LABELS[effectiveRole]}
						</span>
					</span>
					<ChevronDown className="size-4 text-muted-foreground" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-60">
				<DropdownMenuLabel className="font-normal">
					<span className="block truncate text-sm font-medium">{name}</span>
					<span className="block truncate text-xs text-muted-foreground">
						{user.email}
					</span>
					<span className="block truncate text-xs text-muted-foreground">
						{ROLE_LABELS[effectiveRole]}
					</span>
				</DropdownMenuLabel>
				<DropdownMenuSeparator />
				<DropdownMenuLabel className="text-xs text-muted-foreground">
					Tema
				</DropdownMenuLabel>
				{ORDER.map((option) => {
					const Icon = ICONS[option];
					return (
						<DropdownMenuItem key={option} onSelect={() => setTheme(option)}>
							<Icon />
							{THEME_LABELS[option]}
							{option === theme ? <Check className="ml-auto" /> : null}
						</DropdownMenuItem>
					);
				})}
				<DropdownMenuSeparator />
				<DropdownMenuItem
					disabled={logout.isPending}
					onSelect={() => logout.mutate()}
				>
					<LogOut />
					Cerrar sesión
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
