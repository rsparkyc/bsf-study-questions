import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import LessonContainer, { mergeAnswers } from "./LessonContainerComponent";

const mockMakeDay = (id: number, dow: number, qid: number, qtext: string) => ({
    lessonDayId: id,
    lessonId: 1,
    dayOfWeek: dow,
    lessonDayTranslations: [
        {
            languageId: 1,
            title: `Day ${dow}\nSub ${dow}`,
            mainTitle: `Day ${dow}`,
            subTitle: `Sub ${dow}`,
        },
    ],
    lessonDayQuestions: [
        {
            lessonDayQuestionId: qid,
            questionNumber: 1,
            questionSubNumber: null,
            isAnswerRequired: true,
            lessonDayQuestionScriptures: [],
            lessonDayQuestionTranslations: [
                { languageId: 1, questionText: qtext },
            ],
        },
    ],
    lessonDayScriptures: [],
});

const mockStudy = {
    studyId: 1,
    code: "S1",
    displayName: "Study One",
    numberLessons: 1,
    seriesNumber: 1,
    releaseYear: 2024,
    isActive: true,
    lessons: [
        {
            lessonId: 1,
            lessonNumber: 1,
            scripture: "John",
            title: "Lesson 1",
            isActive: true,
            lessonScriptures: [],
            lessonTranslations: [
                {
                    languageId: 1,
                    scripture: "John",
                    title: "Lesson 1",
                    focusVerse: null,
                },
            ],
            lessonDays: [
                mockMakeDay(11, 1, 101, "Question one?"),
                mockMakeDay(22, 2, 202, "Question two?"),
            ],
        },
    ],
};

jest.mock("../api/bsf/AuthContext", () => ({
    __esModule: true,
    AuthContextHolder: {
        getAuthContext: () => ({ timeRemaining: () => 100, personId: 1 }),
    },
}));

jest.mock("../api/bsf/cache/idbCache", () => ({
    cacheGet: async () => undefined,
    cacheSet: async () => {},
    cachePrune: async () => {},
}));

jest.mock("../api/bsf/studyData", () => ({
    loadLessonIndex: async () => [
        {
            studyId: 1,
            code: "S1",
            displayName: "Study One",
            releaseYear: 2024,
            isActive: true,
            version: "v1",
            lessons: [],
        },
    ],
    loadStudyContent: async () => mockStudy,
    loadStudyScriptures: async () => [],
    studyFromIndex: (s: any) => ({
        studyId: s.studyId,
        code: s.code,
        displayName: s.displayName,
        numberLessons: 1,
        seriesNumber: 0,
        releaseYear: s.releaseYear,
        isActive: s.isActive,
        lessons: [],
    }),
}));

jest.mock("./LectureAndNotesComponent", () => ({
    __esModule: true,
    default: () => null,
}));

jest.mock("../api/openAi/OpenAiCompletionRequest", () => ({
    OpenAiCompletionRequest: class {
        makeRequest() {
            return Promise.resolve({ choices: [] });
        }
    },
}));

const mockAnswersMakeRequest = jest.fn();
jest.mock("../api/bsf/requests/AnswersRequest", () => ({
    AnswersRequest: class {
        makeRequest() {
            return mockAnswersMakeRequest();
        }
    },
}));

const mockSaveMakeRequest = jest.fn();
jest.mock("../api/bsf/requests/SaveQuestionRequest", () => ({
    SaveQuestionRequest: class {
        makeRequest() {
            return mockSaveMakeRequest();
        }
    },
}));

let mockConsoleLog: jest.SpyInstance;
let mockConsoleError: jest.SpyInstance;

beforeEach(() => {
    localStorage.clear();
    mockAnswersMakeRequest.mockReset();
    mockAnswersMakeRequest.mockImplementation(async () => ({ data: [] }));
    mockSaveMakeRequest.mockReset();
    mockSaveMakeRequest.mockImplementation(async () => "");
});

beforeAll(() => {
    mockConsoleLog = jest.spyOn(console, "log").mockImplementation(() => {});
    mockConsoleError = jest
        .spyOn(console, "error")
        .mockImplementation(() => {});
});

afterAll(() => {
    mockConsoleLog.mockRestore();
    mockConsoleError.mockRestore();
});

const openFirstLessonDay = async () => {
    fireEvent.click(await screen.findByText("Select Study"));
    fireEvent.click(await screen.findByRole("button", { name: /Lesson 1/ }));
    fireEvent.click((await screen.findAllByRole("button", { name: "Day 1" }))[0]);
    await screen.findByText(/Question one\?/);
};

const switchToDay = async (day: number) => {
    fireEvent.click(
        (await screen.findAllByRole("button", { name: `Day ${day}` }))[0]
    );
    await screen.findByText(
        day === 1 ? /Question one\?/ : /Question two\?/
    );
};

const answerTextarea = (container: HTMLElement) =>
    container.querySelector("textarea.typeahead-input") as HTMLTextAreaElement;

test("answer on day 1 is still shown after visiting day 2 and returning", async () => {
    const { container } = render(<LessonContainer />);

    await openFirstLessonDay();
    fireEvent.change(answerTextarea(container), {
        target: { value: "My answer" },
    });
    expect(answerTextarea(container).value).toBe("My answer");

    await switchToDay(2);
    await switchToDay(1);
    await waitFor(() =>
        expect(answerTextarea(container).value).toBe("My answer")
    );
});

test("answer typed before the answers response arrives survives day switching", async () => {
    let resolveAnswers: (value: any) => void = () => {};
    mockAnswersMakeRequest.mockImplementationOnce(
        () =>
            new Promise((resolve) => {
                resolveAnswers = resolve;
            })
    );

    const { container } = render(<LessonContainer />);

    await openFirstLessonDay();
    fireEvent.change(answerTextarea(container), {
        target: { value: "Early answer" },
    });

    resolveAnswers({ data: [] });
    await switchToDay(2);
    await switchToDay(1);
    await waitFor(() =>
        expect(answerTextarea(container).value).toBe("Early answer")
    );
});

test("answer survives day switching when the answers request fails", async () => {
    mockAnswersMakeRequest.mockRejectedValueOnce(new Error("network error"));

    const { container } = render(<LessonContainer />);

    await openFirstLessonDay();
    fireEvent.change(answerTextarea(container), {
        target: { value: "Offline answer" },
    });

    await switchToDay(2);
    await switchToDay(1);
    await waitFor(() =>
        expect(answerTextarea(container).value).toBe("Offline answer")
    );
});

test("mergeAnswers keeps server answers and prefers local edits", () => {
    const answer = (
        lessonDayQuestionId: number,
        answerText: string
    ) => ({
        lessonDayQuestionId,
        answerText,
        creationTime: "",
        lastModifiedTime: "",
        personId: 0,
    });

    const merged = mergeAnswers(
        {
            data: [
                answer(1, "local edit"),
                answer(2, "local new"),
            ],
        },
        {
            data: [
                answer(1, "server value"),
                answer(3, "server only"),
            ],
        }
    );

    expect(merged.data).toHaveLength(3);
    expect(
        merged.data.find((a) => a.lessonDayQuestionId === 1)?.answerText
    ).toBe("local edit");
    expect(
        merged.data.find((a) => a.lessonDayQuestionId === 2)?.answerText
    ).toBe("local new");
    expect(
        merged.data.find((a) => a.lessonDayQuestionId === 3)?.answerText
    ).toBe("server only");
});
