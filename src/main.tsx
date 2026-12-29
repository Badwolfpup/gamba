// The page in the computer's program.
import { desktopDevice, type Bridge } from './device'
import { show } from './show'
show(desktopDevice((window as unknown as { gamba: Bridge }).gamba))
