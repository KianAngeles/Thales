// A saved attempt's score as a whole percentage. Pure and client-safe, like
// the rest of domain/.

export function getScorePercentage(correctAnswers: number, totalQuestions: number) {
  if (totalQuestions === 0) {
    return 0;
  }

  return Math.round((correctAnswers / totalQuestions) * 100);
}
