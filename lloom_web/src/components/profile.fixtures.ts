export type ProfilePresentation =
    | { status: "logged-out" }
    | { status: "logged-in"; name: string; email: string; initials: string };
