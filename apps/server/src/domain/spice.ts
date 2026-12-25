/**
 * The spice scale of the dataset, 0 to 5. Dishes known to be hot (Chettinad
 * chicken, Hyderabadi biryani, prawn curry) go from 3 to 5 there, and desserts
 * and plain rice stay at 0 or 1.
 */
export const MAX_SPICE = 5;
/** "Something spicy" means at least this. */
export const SPICY = 3;
/** "Not spicy" means at most this. */
export const MILD = 1;
