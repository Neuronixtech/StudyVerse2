import { institutionEdition } from "./edition";

export const brandName = "Photon Educare";

export const company = {
  legalName: "Photon Educare Private Limited",
  website: "https://photoneducare.com",
  email: "support@photoneducare.com",
  mobile: "9731567830",
  tagline: "Conceive + Believe = Achieve",
  overview: institutionEdition
    ? "Photon Educare helps schools and coaching institutes prepare examination papers for NEET, JEE and other entrance exams from a reviewed question bank."
    : "We help students build strong foundations for NEET, JEE and other entrance exams through personalised learning, study materials and regular assessment.",
  founder: "Dr. Veeresh Kalkori, M.Sc., Ph.D. (VTU)",
  director: "Asharani V Kalkori",
} as const;

export const learningBenefits: readonly string[] = institutionEdition ? [
  "Reviewed questions in the exam categories your institution licenses",
  "Sections, marks, negative marking and optional questions, added up for you",
  "A clean paper with your institution's name, ready to review before you use it",
] : [
  "Personalised learning environment",
  "Flexible scheduling options",
  "Systematic guidance from top educators",
  "Regular performance assessment",
];
