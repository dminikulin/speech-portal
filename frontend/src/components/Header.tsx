import { UserCircle } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu"
import { Button } from "@base-ui/react"
import { useAuth } from "@/hooks/useAuth"

export default function Header() {
  const { user, logout } = useAuth()

  return (
    <header className="box-border flex w-full flex-row justify-between border-1 border-b-zinc-500 bg-zinc-100 p-4">
      <h1 className="text-2xl font-semibold">Speech portal</h1>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button>
              <UserCircle className="duration-200 ease-in-out hover:text-stone-500"></UserCircle>
            </Button>
          }
        ></DropdownMenuTrigger>
        <DropdownMenuContent className="w-max min-w-40" align="start">
          <DropdownMenuGroup>
            {user?.name ? (
              <>
                <DropdownMenuItem
                  className="font-semibold whitespace-nowrap text-zinc-800"
                  disabled
                >
                  {user.name}
                </DropdownMenuItem>
                <DropdownMenuLabel>{user?.email}</DropdownMenuLabel>
              </>
            ) : (
              <DropdownMenuItem className="whitespace-nowrap" disabled>
                {user?.email}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator></DropdownMenuSeparator>
            <DropdownMenuItem className="text-red-400" onClick={logout}>
              Log out
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  )
}
